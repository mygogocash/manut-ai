//! What the desktop keeps for reaching other machines (item 108e, docs/multi-machine.md, part 12): one more generic
//! password item in the login keychain, beside the API session and the Mac's own `remote` item (service
//! `xyz.manut.desktop.api`, account `machines`), holding a small JSON document. For each machine this desktop paired with
//! it has the relay's host id, this desktop's device id there, its relay door token, K (the secret every session with
//! that machine is proved with, as 64 lowercase hex digits), the passkey's key and credential id, the relying party the
//! key was made for, and the machine's tailnet door if it said it has one. Never in a file, never in a log, and never in
//! the page's storage: the browser keeps these in IndexedDB, the desktop's page keeps nothing of them.
//!
//! The page (src/machines/keys.ts) reads the item with `machine_keys_read` and changes it only through narrow commands,
//! as it does `remote` (remote_keys.rs). A script injected into the window can call every command the page can (third
//! review, 26 Nov 2026), so the shell hands out as little as the page needs:
//! - The passkey's private half never leaves the shell. The shell makes the key (`machine_passkey_make`) and signs with
//!   it itself (`machine_passkey_sign`), each only after macOS's own sheet was answered for that one use
//!   (machine_passkey.rs). The page is given the credential id and nothing of the key.
//! - K and the door token are in the page's read, since the page runs the channel and dials the door. The page imports K
//!   at once as a key script cannot read back, and keeps neither in any storage. The shell cannot tell the page from a
//!   script in it: a script could read them as it could in the Mac's own `remote` read while its switch is on.
//! - A machine is added only while the shell has a pairing window open (`machine_pairing`, at most five minutes, one
//!   machine a window), and only for the key the shell made for that very window.
//!
//! macOS only for now: elsewhere the commands answer `unavailable`, and the page keeps nothing.

#[cfg(any(target_os = "macos", test))]
use crate::machine_passkey::{self, Ceremony, Presence};
#[cfg(any(target_os = "macos", test))]
use crate::remote_keys::{b64url, from_b64url, is_b64url, is_device_id, is_hex64, valid_host};
use crate::remote_keys::HostKey;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use zeroize::{Zeroize, Zeroizing};

/// The keychain item's account, beside `session`, `outpost`, `shop-cache-key` and `remote`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const ACCOUNT: &str = "machines";

/// The most machines one desktop pairs with.
#[cfg(any(target_os = "macos", test))]
pub const MAX_MACHINES: usize = 32;
/// How many spent door ids are kept: a code lasts two minutes on its machine, so a few are plenty (as the page's vault).
#[cfg(any(target_os = "macos", test))]
pub const MAX_SPENT: usize = 32;
/// A credential id is at most 1023 bytes (WebAuthn Level 3, section 6.5.1): 1364 base64url characters.
#[cfg(any(target_os = "macos", test))]
const MAX_CREDENTIAL_CHARS: usize = 1364;
/// How long a pairing window stays open: the code's two minutes, then two for the passkey, and one to spare.
pub const PAIRING_WINDOW: Duration = Duration::from_secs(5 * 60);
/// What a sheet says when the page gave no words: after "Manut AI is trying to".
#[cfg(any(target_os = "macos", test))]
const DEFAULT_REASON: &str = "use the key you made for a machine";

/// A machine's tailnet door: its name (`mini.tail1234.ts.net`) and the door's one fixed port.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Road {
    pub name: String,
    pub port: u16,
}

fn valid_road(road: &Road) -> bool {
    crate::tailscale::name_ok(&road.name) && road.port == crate::tailscale_serve::DOOR_PORT
}

/// One machine this desktop paired with. `k`, `token` and the key's private half are wiped when it is dropped.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Machine {
    /// The relay's name for the machine: a SHA-256, 43 base64url characters.
    pub host: String,
    /// This desktop's device id on that machine, upper case, 8-4-4-4-12.
    pub device: String,
    /// This desktop's relay door token for that machine, 32 bytes as base64url.
    pub token: String,
    /// K, 64 lowercase hex digits.
    pub k: String,
    /// The passkey's credential id, base64url.
    pub credential: String,
    /// The passkey's key, as the JWK's fields. Only the shell holds `d`.
    pub key: HostKey,
    /// The relying party the key was made for: the API's host, and its exact origin.
    pub rp_id: String,
    pub origin: String,
    pub paired_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub road: Option<Road>,
}

impl Drop for Machine {
    fn drop(&mut self) {
        self.k.zeroize();
        self.token.zeroize();
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Doc {
    pub v: u32,
    pub machines: Vec<Machine>,
    /// The doors of the pairing codes this desktop started, newest last: a code is one try on each side.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spent: Vec<String>,
}

impl Default for Doc {
    fn default() -> Self {
        Doc { v: 1, machines: Vec::new(), spent: Vec::new() }
    }
}

#[cfg(any(target_os = "macos", test))]
pub fn valid_machine(m: &Machine) -> bool {
    is_b64url(&m.host, 43, 43)
        && is_device_id(&m.device)
        && is_b64url(&m.token, 43, 43)
        && is_hex64(&m.k)
        && is_b64url(&m.credential, 1, MAX_CREDENTIAL_CHARS)
        && valid_host(&m.key)
        && machine_passkey::rp_id_ok(&m.rp_id)
        && machine_passkey::origin_ok(&m.origin, &m.rp_id)
        && m.paired_at <= u64::MAX / 2
        && m.road.as_ref().is_none_or(valid_road)
}

#[cfg(any(target_os = "macos", test))]
fn valid_door(door: &str) -> bool {
    !door.is_empty() && door.len() <= 64 && door.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// The whole document, checked: version 1, at most 32 valid machines, no host or credential twice, valid spent doors.
#[cfg(any(target_os = "macos", test))]
pub fn valid_doc(doc: &Doc) -> bool {
    doc.v == 1
        && doc.machines.len() <= MAX_MACHINES
        && doc.machines.iter().all(valid_machine)
        && doc.machines.iter().enumerate().all(|(i, m)| doc.machines[..i].iter().all(|e| e.host != m.host && e.credential != m.credential))
        && doc.spent.len() <= MAX_SPENT
        && doc.spent.iter().all(|d| valid_door(d))
}

/// The document an item holds, or `None` for an item that is missing or that this build cannot read: a damaged item is
/// never half read, and the next change replaces it.
#[cfg(any(target_os = "macos", test))]
pub fn parse(text: &str) -> Option<Doc> {
    serde_json::from_str::<Doc>(text).ok().filter(valid_doc)
}

/// The document as the item keeps it, in a buffer wiped when dropped.
#[cfg(any(target_os = "macos", test))]
pub fn write_text(doc: &Doc) -> Result<Zeroizing<String>, &'static str> {
    if !valid_doc(doc) {
        return Err("invalid");
    }
    serde_json::to_string(doc).map(Zeroizing::new).map_err(|_| "invalid")
}

/// One machine as the page is given it: everything but the passkey's key and the origin. K and the door token are here
/// because the page runs the channel with them (see the module's note).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PageMachine<'a> {
    host: &'a str,
    device: &'a str,
    token: &'a str,
    k: &'a str,
    credential: &'a str,
    rp_id: &'a str,
    paired_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    road: Option<&'a Road>,
}

#[derive(Serialize)]
struct PageDoc<'a> {
    v: u32,
    machines: Vec<PageMachine<'a>>,
}

/// What the page is given of the document, in a buffer wiped when dropped. The passkey's key is never in it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn page_text(doc: &Doc) -> Result<Zeroizing<String>, &'static str> {
    let page = PageDoc {
        v: doc.v,
        machines: doc
            .machines
            .iter()
            .map(|m| PageMachine { host: &m.host, device: &m.device, token: &m.token, k: &m.k, credential: &m.credential, rp_id: &m.rp_id, paired_at: m.paired_at, road: m.road.as_ref() })
            .collect(),
    };
    serde_json::to_string(&page).map(Zeroizing::new).map_err(|_| "invalid")
}

/// Adds a machine. Refused for a malformed record, a host or a passkey already held, and past the most machines.
#[cfg(any(target_os = "macos", test))]
pub fn with_machine(mut doc: Doc, machine: Machine) -> Result<Doc, &'static str> {
    if !valid_machine(&machine) {
        return Err("invalid");
    }
    if doc.machines.iter().any(|m| m.host == machine.host) {
        return Err("exists");
    }
    if doc.machines.iter().any(|m| m.credential == machine.credential) {
        return Err("credential_taken");
    }
    if doc.machines.len() >= MAX_MACHINES {
        return Err("full");
    }
    doc.machines.push(machine);
    Ok(doc)
}

/// Forgets a machine, K, the door token and the passkey's key with it. Forgetting one that is not there is not an error.
pub fn without_machine(mut doc: Doc, host: &str) -> Doc {
    doc.machines.retain(|m| m.host != host);
    doc
}

/// Keeps, or drops with `None`, a machine's tailnet door. Refused for a machine not kept and for a door that is not the
/// door's one port under a plain `ts.net` name.
pub fn with_road(mut doc: Doc, host: &str, road: Option<Road>) -> Result<Doc, &'static str> {
    if road.as_ref().is_some_and(|r| !valid_road(r)) {
        return Err("invalid");
    }
    let machine = doc.machines.iter_mut().find(|m| m.host == host).ok_or("not_found")?;
    machine.road = road;
    Ok(doc)
}

/// Marks a code's door as started, and says whether it was new. An old one stays where it was.
#[cfg(any(target_os = "macos", test))]
pub fn with_spent(mut doc: Doc, door: &str) -> Result<(Doc, bool), &'static str> {
    if !valid_door(door) {
        return Err("invalid");
    }
    if doc.spent.iter().any(|d| d == door) {
        return Ok((doc, false));
    }
    doc.spent.push(door.to_string());
    let extra = doc.spent.len().saturating_sub(MAX_SPENT);
    doc.spent.drain(..extra);
    Ok((doc, true))
}

/// A key the shell made in a pairing window, kept in memory until the page adds the machine it is for.
#[cfg(any(target_os = "macos", test))]
struct Pending {
    key: HostKey,
    credential: String,
    rp_id: String,
    origin: String,
}

/// The shell's own record of a pairing under way: whether the page opened the window, and the key made in it. The page
/// opens it while a pairing shows; the shell cannot tell the page from a script in it, but no key is made and no
/// machine is added without one, and each window adds at most one machine.
#[derive(Default)]
pub struct Pairing {
    until: Option<Instant>,
    #[cfg(any(target_os = "macos", test))]
    pending: Option<Pending>,
}

impl Pairing {
    /// Opens the window for `PAIRING_WINDOW`, or closes it and lets go of any key made in it.
    pub fn set(&mut self, open: bool, now: Instant) {
        #[cfg(any(target_os = "macos", test))]
        {
            self.pending = None;
        }
        self.until = open.then_some(now + PAIRING_WINDOW);
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn require_open(&self, now: Instant) -> Result<(), &'static str> {
        match self.until {
            Some(until) if now < until => Ok(()),
            _ => Err("no_pairing"),
        }
    }

    #[cfg(any(target_os = "macos", test))]
    fn hold(&mut self, pending: Pending) {
        self.pending = Some(pending);
    }

    /// Spends the window for one machine: its key, if the page names the credential and relying party it was made for.
    #[cfg(any(target_os = "macos", test))]
    fn take(&mut self, now: Instant, credential: &str, rp_id: &str) -> Result<Pending, &'static str> {
        let open = self.require_open(now);
        let until = self.until.take();
        let pending = self.pending.take();
        match (open, until, pending) {
            (Ok(()), Some(_), Some(p)) if p.credential == credential && p.rp_id == rp_id => Ok(p),
            _ => Err("no_pairing"),
        }
    }
}

static PAIRING: Mutex<Pairing> = Mutex::new(Pairing {
    until: None,
    #[cfg(any(target_os = "macos", test))]
    pending: None,
});

/// The app's one pairing window.
pub fn pairing() -> MutexGuard<'static, Pairing> {
    PAIRING.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the page asks to make a passkey: the relying party as the machine names it, the machine's 32-byte challenge, and
/// the words the sheet shows.
#[cfg(any(target_os = "macos", test))]
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MakeRequest {
    pub rp_id: String,
    pub origin: String,
    pub challenge: String,
    pub reason: String,
}
// Elsewhere these commands answer `unavailable` and read nothing of a request, so a request keeps no fields (a field
// no code reads is a warning), and any request is read as the empty one and answered `unavailable`.
#[cfg(not(any(target_os = "macos", test)))]
#[derive(Deserialize)]
pub struct MakeRequest {}

/// A creation as `navigator.credentials.create()` would return it, each part as base64url.
#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Registration {
    pub credential_id: String,
    #[serde(rename = "clientDataJSON")]
    pub client_data_json: String,
    pub authenticator_data: String,
}

/// What the page asks to sign: the credential of one machine, its relying party, the 32-byte decision challenge, and the
/// words the sheet shows.
#[cfg(any(target_os = "macos", test))]
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SignRequest {
    pub credential: String,
    pub rp_id: String,
    pub challenge: String,
    pub reason: String,
}
#[cfg(not(any(target_os = "macos", test)))]
#[derive(Deserialize)]
pub struct SignRequest {}

/// An answer as `navigator.credentials.get()` would return it, each part as base64url.
#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Assertion {
    pub credential_id: String,
    #[serde(rename = "clientDataJSON")]
    pub client_data_json: String,
    pub authenticator_data: String,
    pub signature: String,
}

/// A machine as the page hands it to be kept, once the machine said it is paired. The passkey's key and the origin are
/// not in it: they are the ones the shell made and kept in the pairing window.
#[cfg(any(target_os = "macos", test))]
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct MachineIn {
    pub host: String,
    pub device: String,
    pub token: String,
    pub k: String,
    pub credential: String,
    pub rp_id: String,
    pub paired_at: u64,
    #[serde(default)]
    pub road: Option<Road>,
}
#[cfg(not(any(target_os = "macos", test)))]
#[derive(Deserialize)]
pub struct MachineIn {}

#[cfg(any(target_os = "macos", test))]
fn challenge_of(text: &str) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    from_b64url(text).filter(|c| c.len() == 32).ok_or("invalid")
}

#[cfg(any(target_os = "macos", test))]
fn reason_of(text: &str) -> String {
    let reason = machine_passkey::clean_reason(text);
    if reason.is_empty() { DEFAULT_REASON.to_string() } else { reason }
}

/// Makes a key for a machine being paired and says what `navigator.credentials.create()` would: after the person's own
/// unlock, only inside an open pairing window, for a relying party and origin that agree. The key waits in memory for
/// `add_machine`; nothing is kept in the keychain until the machine said it is paired. `new_key` is the system's
/// generator (a stand-in in a test).
#[cfg(any(target_os = "macos", test))]
pub fn make_registration(
    window: &Mutex<Pairing>,
    presence: &dyn Presence,
    request: &MakeRequest,
    now: impl Fn() -> Instant,
    new_key: impl FnOnce() -> Result<HostKey, &'static str>,
) -> Result<Registration, &'static str> {
    window.lock().unwrap_or_else(|e| e.into_inner()).require_open(now())?;
    if !machine_passkey::rp_id_ok(&request.rp_id) || !machine_passkey::origin_ok(&request.origin, &request.rp_id) {
        return Err("invalid");
    }
    let challenge = challenge_of(&request.challenge)?;
    presence.confirm(&reason_of(&request.reason)).map_err(|refusal| refusal.code())?;
    // The window may have closed while the sheet was open: nothing is made then.
    window.lock().unwrap_or_else(|e| e.into_inner()).require_open(now())?;
    let key = new_key()?;
    let x = from_b64url(&key.x).filter(|b| b.len() == 32).ok_or("invalid")?;
    let y = from_b64url(&key.y).filter(|b| b.len() == 32).ok_or("invalid")?;
    let credential_id = machine_passkey::credential_id(&x, &y);
    let authenticator_data = machine_passkey::registration_data(&request.rp_id, &credential_id, &x, &y);
    let client_data = machine_passkey::client_data(Ceremony::Create, &challenge, &request.origin);
    let registration = Registration {
        credential_id: b64url(&credential_id),
        client_data_json: b64url(client_data.as_bytes()),
        authenticator_data: b64url(&authenticator_data),
    };
    window.lock().unwrap_or_else(|e| e.into_inner()).hold(Pending { key, credential: registration.credential_id.clone(), rp_id: request.rp_id.clone(), origin: request.origin.clone() });
    Ok(registration)
}

/// The record to keep for a machine the page says is paired: the page's fields and the key the shell made, spending the
/// pairing window. Refused with no window, no key made in it, or a credential or relying party other than that key's.
#[cfg(any(target_os = "macos", test))]
pub fn machine_from(window: &Mutex<Pairing>, now: Instant, given: MachineIn) -> Result<Machine, &'static str> {
    let pending = window.lock().unwrap_or_else(|e| e.into_inner()).take(now, &given.credential, &given.rp_id)?;
    let machine = Machine {
        host: given.host.clone(),
        device: given.device.clone(),
        token: given.token.clone(),
        k: given.k.clone(),
        credential: given.credential.clone(),
        key: pending.key.clone(),
        rp_id: pending.rp_id.clone(),
        origin: pending.origin.clone(),
        paired_at: given.paired_at,
        road: given.road.clone(),
    };
    if valid_machine(&machine) { Ok(machine) } else { Err("invalid") }
}

/// What one machine's key may sign, found by the credential the page names: the machine's own record, never anything the
/// page sends beyond that.
#[cfg(any(target_os = "macos", test))]
struct Signer {
    key: HostKey,
    rp_id: String,
    origin: String,
}

#[cfg(any(target_os = "macos", test))]
fn signer_for(doc: &Doc, request: &SignRequest) -> Result<Signer, &'static str> {
    let machine = doc.machines.iter().find(|m| m.credential == request.credential).ok_or("not_found")?;
    if machine.rp_id != request.rp_id {
        return Err("wrong_rp");
    }
    Ok(Signer { key: machine.key.clone(), rp_id: machine.rp_id.clone(), origin: machine.origin.clone() })
}

/// Signs one challenge as `navigator.credentials.get()` would, after the person's own unlock. `sign_der` is Security's
/// signing with the key (a stand-in in a test). The doc is read before the sheet opens, and nothing is held open while
/// it does, so a person who leaves the sheet waiting blocks nothing else.
#[cfg(any(target_os = "macos", test))]
pub fn sign_assertion(
    doc: &Doc,
    presence: &dyn Presence,
    request: &SignRequest,
    sign_der: impl FnOnce(&HostKey, &[u8]) -> Result<Vec<u8>, &'static str>,
) -> Result<Assertion, &'static str> {
    let signer = signer_for(doc, request)?;
    let challenge = challenge_of(&request.challenge)?;
    presence.confirm(&reason_of(&request.reason)).map_err(|refusal| refusal.code())?;
    let authenticator_data = machine_passkey::assertion_data(&signer.rp_id);
    let client_data = machine_passkey::client_data(Ceremony::Get, &challenge, &signer.origin);
    let signature = sign_der(&signer.key, &machine_passkey::signed_bytes(&authenticator_data, &client_data))?;
    Ok(Assertion {
        credential_id: request.credential.clone(),
        client_data_json: b64url(client_data.as_bytes()),
        authenticator_data: b64url(&authenticator_data),
        signature: b64url(&signature),
    })
}

/// What the item holds now, as the page is given it (`page_text`: no key), or `None`.
pub fn read() -> Result<Option<Zeroizing<String>>, String> {
    #[cfg(target_os = "macos")]
    return mac::read(&crate::api_link::mac::default_keychain()?).map_err(String::from);
    #[cfg(not(target_os = "macos"))]
    return Err("unavailable".into());
}

/// Opens or closes the pairing window.
pub fn set_pairing(open: bool) {
    pairing().set(open, Instant::now());
}

/// Makes a key for a machine being paired (see `make_registration`), asking the person with macOS's own sheet.
pub fn make_passkey(request: &MakeRequest) -> Result<Registration, String> {
    #[cfg(target_os = "macos")]
    return make_registration(&PAIRING, &machine_passkey::Os, request, Instant::now, crate::remote_keys::relay_key::make).map_err(String::from);
    #[cfg(not(target_os = "macos"))]
    return {
        let _ = request;
        Err("unavailable".into())
    };
}

/// Keeps a machine the page says is paired, with the key the shell made for it, spending the pairing window.
pub fn add_machine(given: MachineIn) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return {
        let machine = machine_from(&PAIRING, Instant::now(), given)?;
        change(|doc| with_machine(doc, machine))
    };
    #[cfg(not(target_os = "macos"))]
    return {
        let _ = given;
        Err("unavailable".into())
    };
}

/// Signs one challenge with a machine's key, after the person's own unlock (see `sign_assertion`).
pub fn sign_passkey(request: &SignRequest) -> Result<Assertion, String> {
    #[cfg(target_os = "macos")]
    return mac::sign(&crate::api_link::mac::default_keychain()?, &machine_passkey::Os, request).map_err(String::from);
    #[cfg(not(target_os = "macos"))]
    return {
        let _ = request;
        Err("unavailable".into())
    };
}

/// Runs one change on the held document and writes it back.
pub fn change(edit: impl FnOnce(Doc) -> Result<Doc, &'static str>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return mac::change(&crate::api_link::mac::default_keychain()?, edit).map_err(String::from);
    #[cfg(not(target_os = "macos"))]
    return {
        let _ = edit;
        Err("unavailable".into())
    };
}

/// Marks a code's door as started and says whether it was new, in one step under the keychain lock, so two windows
/// starting one code at once are told apart.
pub fn spend(door: &str) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    return mac::spend(&crate::api_link::mac::default_keychain()?, door).map_err(String::from);
    #[cfg(not(target_os = "macos"))]
    return {
        let _ = door;
        Err("unavailable".into())
    };
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::{page_text, parse, sign_assertion, with_spent, write_text, Assertion, Doc, SignRequest, ACCOUNT};
    use crate::api_link::mac::{read_item, write_item};
    use crate::machine_passkey::Presence;
    use crate::remote_keys::relay_key;
    use security_framework::os::macos::keychain::SecKeychain;
    use std::sync::Mutex;
    use zeroize::Zeroizing;

    /// Reading the document and writing it back are one step under this lock, so two changes at once never lose one.
    static LOCK: Mutex<()> = Mutex::new(());

    fn held(keychain: &SecKeychain) -> Result<Option<Doc>, &'static str> {
        Ok(read_item(keychain, ACCOUNT)?.and_then(|text| parse(&text)))
    }

    /// The item as the page is given it: no key.
    pub fn read(keychain: &SecKeychain) -> Result<Option<Zeroizing<String>>, &'static str> {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        match held(keychain)? {
            Some(doc) => page_text(&doc).map(Some),
            None => Ok(None),
        }
    }

    pub fn change(keychain: &SecKeychain, edit: impl FnOnce(Doc) -> Result<Doc, &'static str>) -> Result<(), &'static str> {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let doc = held(keychain)?.unwrap_or_default();
        let next = edit(doc)?;
        write_item(keychain, ACCOUNT, &write_text(&next)?)
    }

    pub fn spend(keychain: &SecKeychain, door: &str) -> Result<bool, &'static str> {
        let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let doc = held(keychain)?.unwrap_or_default();
        let (next, fresh) = with_spent(doc, door)?;
        if fresh {
            write_item(keychain, ACCOUNT, &write_text(&next)?)?;
        }
        Ok(fresh)
    }

    /// Signs for the machine whose credential the request names. The lock is held only to read the item, not while the
    /// sheet is open.
    pub fn sign(keychain: &SecKeychain, presence: &dyn Presence, request: &SignRequest) -> Result<Assertion, &'static str> {
        let doc = {
            let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
            held(keychain)?.ok_or("not_found")?
        };
        sign_assertion(&doc, presence, request, relay_key::sign_der)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::machine_passkey::tests::Person;
    use crate::machine_passkey::Refusal;

    const D: &str = "ND3D5rH1njNLwBqTX5kqQnpFLNKx73U6tRrpFvS5o1g";
    const X: &str = "ib4IYB2I05R5eSGPoGQYYa5fikBQPHuN_FW2mvDAWps";
    const Y: &str = "WwwTFjoML5S42ZLKXTw3B9rhDJgQakFJ53yDPYXnlnE";
    const TOKEN_HASH: &str = "okZozeX-5QrWGv0EoFHBLlAgh6-UCySRqSr_W8iAhqw";

    fn key() -> HostKey {
        HostKey { d: D.into(), x: X.into(), y: Y.into() }
    }

    fn credential() -> String {
        b64url(&machine_passkey::credential_id(&from_b64url(X).unwrap(), &from_b64url(Y).unwrap()))
    }

    fn machine(n: u8) -> Machine {
        Machine {
            host: b64url(&[n; 32]),
            device: format!("00000000-0000-4000-8000-0000000000{n:02X}"),
            token: TOKEN_HASH.into(),
            k: format!("{:02x}", n).repeat(32),
            credential: format!("credential-{n}"),
            key: key(),
            rp_id: "dev.manut.xyz".into(),
            origin: "https://dev.manut.xyz".into(),
            paired_at: 1_800_000_000_000,
            road: None,
        }
    }

    fn machine_with(n: u8, change: impl FnOnce(&mut Machine)) -> Machine {
        let mut m = machine(n);
        change(&mut m);
        m
    }

    fn given(n: u8) -> MachineIn {
        let m = machine(n);
        MachineIn { host: m.host.clone(), device: m.device.clone(), token: m.token.clone(), k: m.k.clone(), credential: credential(), rp_id: m.rp_id.clone(), paired_at: m.paired_at, road: None }
    }

    fn make_request() -> MakeRequest {
        MakeRequest { rp_id: "dev.manut.xyz".into(), origin: "https://dev.manut.xyz".into(), challenge: b64url(&[9u8; 32]), reason: "make a key for Mac mini".into() }
    }

    fn sign_request(credential: &str) -> SignRequest {
        SignRequest { credential: credential.into(), rp_id: "dev.manut.xyz".into(), challenge: b64url(&[5u8; 32]), reason: "allow one action on Mac mini".into() }
    }

    #[test]
    fn takes_only_well_formed_machines() {
        assert!(valid_machine(&machine(1)));
        let cases: Vec<(&str, Machine)> = vec![
            ("short host", machine_with(1, |m| m.host = "short".into())),
            ("host with padding", machine_with(1, |m| m.host = format!("{}=", "a".repeat(42)))),
            ("lower-case device id", machine_with(1, |m| m.device = "00000000-0000-4000-8000-00000000000a".into())),
            ("device id without dashes", machine_with(1, |m| m.device = "0".repeat(36))),
            ("short token", machine_with(1, |m| m.token = "a".repeat(42))),
            ("upper-case K", machine_with(1, |m| m.k = "A".repeat(64))),
            ("short K", machine_with(1, |m| m.k = "a".repeat(63))),
            ("empty credential", machine_with(1, |m| m.credential = String::new())),
            ("credential too long", machine_with(1, |m| m.credential = "a".repeat(1365))),
            ("key of another length", machine_with(1, |m| m.key.x = "short".into())),
            ("relying party with a port", machine_with(1, |m| m.rp_id = "dev.manut.xyz:8787".into())),
            ("origin of another host", machine_with(1, |m| m.origin = "https://evil.test".into())),
            ("origin with a path", machine_with(1, |m| m.origin = "https://dev.manut.xyz/x".into())),
            ("a door that is not the door's port", machine_with(1, |m| m.road = Some(Road { name: "mini.tail1.ts.net".into(), port: 443 }))),
            ("a door outside ts.net", machine_with(1, |m| m.road = Some(Road { name: "evil.test".into(), port: 47100 }))),
        ];
        for (why, bad) in cases {
            assert!(!valid_machine(&bad), "{why}");
        }
        assert!(valid_machine(&machine_with(1, |m| m.road = Some(Road { name: "mini.tail1.ts.net".into(), port: 47100 }))));
        assert!(valid_machine(&machine_with(1, |m| { m.rp_id = "localhost".into(); m.origin = "http://localhost:8787".into(); })));
    }

    #[test]
    fn keeps_one_record_a_host_and_one_a_passkey_and_at_most_thirty_two() {
        let mut doc = Doc::default();
        for n in 0..32 {
            doc = with_machine(doc, machine(n)).unwrap();
        }
        assert_eq!(with_machine(doc.clone(), machine(40)), Err("full"));
        let doc = without_machine(doc, &machine(31).host);
        assert_eq!(with_machine(doc.clone(), machine(0)), Err("exists"));
        assert_eq!(with_machine(doc.clone(), machine_with(40, |m| m.credential = machine(0).credential.clone())), Err("credential_taken"));
        assert_eq!(with_machine(doc.clone(), machine_with(40, |m| m.k = "zz".into())), Err("invalid"));
        assert_eq!(with_machine(doc, machine(40)).map(|d| d.machines.len()), Ok(32));
    }

    #[test]
    fn forgets_a_machine_with_everything_it_held() {
        let doc = with_machine(with_machine(Doc::default(), machine(1)).unwrap(), machine(2)).unwrap();
        let after = without_machine(doc.clone(), &machine(1).host);
        let text = write_text(&after).unwrap();
        assert_eq!(after.machines.len(), 1);
        assert!(!text.contains(&machine(1).k) && !text.contains(&machine(1).host), "K and the host are gone from the item");
        assert!(text.contains(&machine(2).k));
        // Forgetting one that is not there changes nothing.
        assert_eq!(without_machine(after.clone(), &machine(1).host), after);
    }

    #[test]
    fn keeps_a_tailnet_door_and_drops_it_again() {
        let doc = with_machine(Doc::default(), machine(1)).unwrap();
        let road = Road { name: "mini.tail1.ts.net".into(), port: 47100 };
        let with = with_road(doc.clone(), &machine(1).host, Some(road.clone())).unwrap();
        assert_eq!(with.machines[0].road, Some(road.clone()));
        assert_eq!(parse(&write_text(&with).unwrap()).unwrap(), with);
        assert_eq!(with_road(with, &machine(1).host, None).unwrap(), doc);
        assert_eq!(with_road(doc.clone(), &machine(2).host, Some(road)), Err("not_found"));
        for bad in [Road { name: "mini.tail1.ts.net".into(), port: 8443 }, Road { name: "mini.example.com".into(), port: 47100 }, Road { name: "a b.ts.net".into(), port: 47100 }] {
            assert_eq!(with_road(doc.clone(), &machine(1).host, Some(bad)), Err("invalid"));
        }
    }

    #[test]
    fn says_whether_a_code_is_new_and_keeps_the_last_thirty_two() {
        let (doc, fresh) = with_spent(Doc::default(), "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D").unwrap();
        assert!(fresh);
        let (doc, again) = with_spent(doc, "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D").unwrap();
        assert!(!again);
        assert_eq!(doc.spent.len(), 1);
        let mut doc = doc;
        for n in 0..40 {
            doc = with_spent(doc, &format!("door-{n}")).unwrap().0;
        }
        assert_eq!(doc.spent.len(), 32);
        assert_eq!(doc.spent.last().map(String::as_str), Some("door-39"));
        assert!(!doc.spent.contains(&"door-0".to_string()));
        for bad in ["", "a b", "a/b", &"a".repeat(65)] {
            assert_eq!(with_spent(Doc::default(), bad).map(|(_, f)| f), Err("invalid"), "{bad}");
        }
    }

    #[test]
    fn reads_a_document_only_whole_and_well_formed() {
        let doc = with_machine(Doc::default(), machine(1)).unwrap();
        let text = write_text(&doc).unwrap();
        assert_eq!(parse(&text), Some(doc.clone()));
        assert!(text.contains("\"rpId\"") && text.contains("\"pairedAt\"") && text.contains("\"credential\""), "{}", text.as_str());
        // No spent list is written while it is empty, and no road while there is none.
        assert!(!text.contains("spent") && !text.contains("road"), "{}", text.as_str());
        for bad in [
            String::new(),
            "not json".into(),
            text.replace("\"v\":1", "\"v\":2"),
            text.replace("\"machines\":[", "\"extra\":1,\"machines\":["),
            text.replace(&machine(1).k, "zz"),
            text.replace("\"paired", "\"also\":1,\"paired"),
        ] {
            assert_eq!(parse(&bad), None, "{bad}");
        }
        // Two machines with one passkey or one host are a document no build writes, and none reads.
        let twice = Doc { machines: vec![machine(1), machine_with(1, |m| m.host = machine(2).host.clone())], ..Doc::default() };
        assert!(write_text(&twice).is_err());
        let again = Doc { machines: vec![machine(1), machine_with(1, |m| m.credential = "other".into())], ..Doc::default() };
        assert!(write_text(&again).is_err());
    }

    #[test]
    fn hands_the_page_the_session_and_never_the_passkeys_key() {
        let doc = with_machine(Doc::default(), machine(1)).unwrap();
        let page = page_text(&doc).unwrap();
        assert!(!page.contains(D) && !page.contains("\"d\"") && !page.contains(X) && !page.contains("\"key\"") && !page.contains("origin"), "{}", page.as_str());
        // What the page runs the channel with, and names the passkey by, is there.
        for kept in [&machine(1).host, &machine(1).device, &machine(1).token, &machine(1).k, &machine(1).credential, "dev.manut.xyz"] {
            assert!(page.contains(kept), "{kept}");
        }
        assert!(page.contains("\"pairedAt\"") && page.contains("\"rpId\""));
    }

    #[test]
    fn opens_a_pairing_window_for_five_minutes_and_one_machine() {
        let t0 = Instant::now();
        let mut window = Pairing::default();
        assert_eq!(window.require_open(t0), Err("no_pairing"));
        window.set(true, t0);
        assert_eq!(window.require_open(t0), Ok(()));
        assert_eq!(window.require_open(t0 + PAIRING_WINDOW), Err("no_pairing"));
        window.set(false, t0);
        assert_eq!(window.require_open(t0), Err("no_pairing"));
        // Opening it again lets go of a key made in the window before.
        window.set(true, t0);
        window.hold(Pending { key: key(), credential: "c".into(), rp_id: "dev.manut.xyz".into(), origin: "https://dev.manut.xyz".into() });
        window.set(true, t0);
        assert!(window.take(t0, "c", "dev.manut.xyz").is_err());
    }

    #[test]
    fn makes_a_creation_the_machine_verifies_only_after_the_sheet_and_inside_the_window() {
        let t0 = Instant::now();
        let window = Mutex::new(Pairing::default());
        let person = Person::yes();
        // No window: no sheet is shown and no key is made.
        let mut made = 0;
        let refused = make_registration(&window, &person, &make_request(), || t0, || { made += 1; Ok(key()) });
        assert_eq!(refused, Err("no_pairing"));
        assert_eq!((made, person.shown.borrow().len()), (0, 0));
        window.lock().unwrap().set(true, t0);
        let reg = make_registration(&window, &person, &make_request(), || t0, || { made += 1; Ok(key()) }).unwrap();
        assert_eq!(made, 1);
        assert_eq!(*person.shown.borrow(), ["make a key for Mac mini"]);
        // What `navigator.credentials.create()` would return: the credential id is the one inside the authenticator data.
        let auth = from_b64url(&reg.authenticator_data).unwrap();
        assert_eq!(auth.len(), 164);
        assert_eq!(b64url(&auth[55..87]), reg.credential_id);
        assert_eq!(reg.credential_id, credential());
        let client: serde_json::Value = serde_json::from_slice(&from_b64url(&reg.client_data_json).unwrap()).unwrap();
        assert_eq!((client["type"].as_str(), client["origin"].as_str()), (Some("webauthn.create"), Some("https://dev.manut.xyz")));
        assert_eq!(client["challenge"], b64url(&[9u8; 32]));
        // Nothing of the key is in what the page is given.
        let json = serde_json::to_string(&reg).unwrap();
        assert!(!json.contains(D) && !json.contains("\"d\""), "{json}");
    }

    #[test]
    fn makes_nothing_when_the_person_closes_the_sheet_or_the_request_is_not_plain() {
        let t0 = Instant::now();
        let window = Mutex::new(Pairing::default());
        window.lock().unwrap().set(true, t0);
        let made = std::cell::Cell::new(0);
        let attempt = |person: &Person, request: &MakeRequest| make_registration(&window, person, request, || t0, || { made.set(made.get() + 1); Ok(key()) });
        assert_eq!(attempt(&Person::says(vec![Err(Refusal::Cancelled)]), &make_request()), Err("cancelled"));
        assert_eq!(attempt(&Person::says(vec![Err(Refusal::Unavailable)]), &make_request()), Err("unavailable"));
        // A challenge that is not 32 bytes, a relying party that is not a host, an origin of another host: refused before the
        // sheet opens, so the person is never asked for something that would be refused.
        let asked = Person::yes();
        for bad in [
            MakeRequest { challenge: b64url(&[1u8; 31]), ..make_request() },
            MakeRequest { challenge: "not base64url!".into(), ..make_request() },
            MakeRequest { rp_id: "dev.manut.xyz:8787".into(), ..make_request() },
            MakeRequest { origin: "https://evil.test".into(), ..make_request() },
            MakeRequest { origin: "http://dev.manut.xyz/".into(), ..make_request() },
        ] {
            assert_eq!(attempt(&asked, &bad), Err("invalid"));
        }
        assert!(asked.shown.borrow().is_empty());
        assert_eq!(made.get(), 0, "no key was made in any of them");
        // Empty words become the shell's own, never an empty string, which macOS refuses.
        let blank = Person::yes();
        assert!(attempt(&blank, &MakeRequest { reason: "\u{7}  ".into(), ..make_request() }).is_ok());
        assert_eq!(*blank.shown.borrow(), [DEFAULT_REASON]);
    }

    #[test]
    fn makes_nothing_when_the_window_closes_while_the_sheet_is_open() {
        let t0 = Instant::now();
        let window = Mutex::new(Pairing::default());
        window.lock().unwrap().set(true, t0);
        struct Closing<'a>(&'a Mutex<Pairing>);
        impl Presence for Closing<'_> {
            fn confirm(&self, _reason: &str) -> Result<(), Refusal> {
                self.0.lock().unwrap().set(false, Instant::now());
                Ok(())
            }
        }
        let mut made = 0;
        let out = make_registration(&window, &Closing(&window), &make_request(), || t0, || { made += 1; Ok(key()) });
        assert_eq!((out, made), (Err("no_pairing"), 0));
    }

    #[test]
    fn adds_a_machine_only_with_the_key_the_window_made_for_it_and_once() {
        let t0 = Instant::now();
        let window = Mutex::new(Pairing::default());
        // No window, no machine.
        assert_eq!(machine_from(&window, t0, given(1)).map(|_| ()), Err("no_pairing"));
        window.lock().unwrap().set(true, t0);
        // A window with no key made in it adds nothing, and is spent.
        assert_eq!(machine_from(&window, t0, given(1)).map(|_| ()), Err("no_pairing"));
        window.lock().unwrap().set(true, t0);
        make_registration(&window, &Person::yes(), &make_request(), || t0, || Ok(key())).unwrap();
        // Another credential or relying party than the key's: refused, and the window is spent either way.
        assert_eq!(machine_from(&window, t0, MachineIn { credential: "someone-elses".into(), ..given(1) }).map(|_| ()), Err("no_pairing"));
        window.lock().unwrap().set(true, t0);
        make_registration(&window, &Person::yes(), &make_request(), || t0, || Ok(key())).unwrap();
        assert_eq!(machine_from(&window, t0, MachineIn { rp_id: "other.manut.xyz".into(), ..given(1) }).map(|_| ()), Err("no_pairing"));
        // The right one is taken once, with the shell's key and the origin it kept, not anything the page said.
        window.lock().unwrap().set(true, t0);
        make_registration(&window, &Person::yes(), &make_request(), || t0, || Ok(key())).unwrap();
        let machine = machine_from(&window, t0, given(1)).unwrap();
        assert_eq!((machine.key.clone(), machine.origin.as_str(), machine.rp_id.as_str()), (key(), "https://dev.manut.xyz", "dev.manut.xyz"));
        assert_eq!(machine_from(&window, t0, given(1)).map(|_| ()), Err("no_pairing"), "one machine a window");
        // A window that ran out adds nothing even with its key made.
        window.lock().unwrap().set(true, t0);
        make_registration(&window, &Person::yes(), &make_request(), || t0, || Ok(key())).unwrap();
        assert_eq!(machine_from(&window, t0 + PAIRING_WINDOW, given(1)).map(|_| ()), Err("no_pairing"));
        // A record the shell would not keep is refused whole.
        window.lock().unwrap().set(true, t0);
        make_registration(&window, &Person::yes(), &make_request(), || t0, || Ok(key())).unwrap();
        assert_eq!(machine_from(&window, t0, MachineIn { k: "zz".into(), ..given(1) }).map(|_| ()), Err("invalid"));
    }

    /// A signer that makes the same signature each time, so what is passed to it can be read.
    fn stand_in_signer(seen: &std::cell::RefCell<Vec<Vec<u8>>>) -> impl Fn(&HostKey, &[u8]) -> Result<Vec<u8>, &'static str> + '_ {
        move |_key, message| {
            seen.borrow_mut().push(message.to_vec());
            Ok(vec![0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01])
        }
    }

    #[test]
    fn signs_the_machines_own_data_after_the_sheet_and_for_its_own_relying_party_only() {
        let doc = with_machine(Doc::default(), machine_with(1, |m| m.credential = credential())).unwrap();
        let seen = std::cell::RefCell::new(Vec::new());
        let person = Person::yes();
        let signer = stand_in_signer(&seen);
        let out = sign_assertion(&doc, &person, &sign_request(&credential()), &signer).unwrap();
        assert_eq!(*person.shown.borrow(), ["allow one action on Mac mini"]);
        let auth = from_b64url(&out.authenticator_data).unwrap();
        assert_eq!(auth.as_slice(), machine_passkey::assertion_data("dev.manut.xyz"));
        let client = String::from_utf8(from_b64url(&out.client_data_json).unwrap().to_vec()).unwrap();
        assert_eq!(client, machine_passkey::client_data(Ceremony::Get, &[5u8; 32], "https://dev.manut.xyz"));
        // What was signed is the data and the hash of the client data, in the one order the machine checks.
        assert_eq!(seen.borrow()[0], machine_passkey::signed_bytes(&auth, &client));
        assert_eq!(out.credential_id, credential());
        // Not found, another relying party, a challenge of another size: refused with no sheet.
        let asked = Person::yes();
        assert_eq!(sign_assertion(&doc, &asked, &sign_request("nobody"), &signer), Err("not_found"));
        assert_eq!(sign_assertion(&doc, &asked, &SignRequest { rp_id: "other.manut.xyz".into(), ..sign_request(&credential()) }, &signer), Err("wrong_rp"));
        assert_eq!(sign_assertion(&doc, &asked, &SignRequest { challenge: b64url(&[1u8; 33]), ..sign_request(&credential()) }, &signer), Err("invalid"));
        assert!(asked.shown.borrow().is_empty());
        assert_eq!(seen.borrow().len(), 1, "nothing else was signed");
    }

    #[test]
    fn signs_nothing_when_the_person_does_not_answer_the_sheet() {
        let doc = with_machine(Doc::default(), machine_with(1, |m| m.credential = credential())).unwrap();
        let seen = std::cell::RefCell::new(Vec::new());
        let signer = stand_in_signer(&seen);
        assert_eq!(sign_assertion(&doc, &Person::says(vec![Err(Refusal::Cancelled)]), &sign_request(&credential()), &signer), Err("cancelled"));
        assert_eq!(sign_assertion(&doc, &Person::says(vec![Err(Refusal::Unavailable)]), &sign_request(&credential()), &signer), Err("unavailable"));
        // Nobody answering is a closed sheet: still nothing signed.
        assert_eq!(sign_assertion(&doc, &Person::says(vec![]), &sign_request(&credential()), &signer), Err("cancelled"));
        assert!(seen.borrow().is_empty());
    }

    #[test]
    fn signs_with_each_machines_own_key_and_origin() {
        let other = HostKey { d: "a".repeat(43), x: "b".repeat(43), y: "c".repeat(43) };
        let doc = with_machine(
            with_machine(Doc::default(), machine_with(1, |m| m.credential = credential())).unwrap(),
            machine_with(2, |m| { m.key = other.clone(); m.rp_id = "localhost".into(); m.origin = "http://localhost:8787".into(); }),
        )
        .unwrap();
        let keys = std::cell::RefCell::new(Vec::new());
        let signer = |k: &HostKey, _m: &[u8]| { keys.borrow_mut().push(k.clone()); Ok(vec![1]) };
        sign_assertion(&doc, &Person::yes(), &sign_request(&credential()), signer).unwrap();
        let out = sign_assertion(&doc, &Person::yes(), &SignRequest { credential: "credential-2".into(), rp_id: "localhost".into(), ..sign_request("") }, signer).unwrap();
        assert_eq!(*keys.borrow(), [key(), other]);
        let client: serde_json::Value = serde_json::from_slice(&from_b64url(&out.client_data_json).unwrap()).unwrap();
        assert_eq!(client["origin"], "http://localhost:8787");
    }

    /// The test data's registration and answer, made by the shell's own code with `Machine`'s test key, read back here
    /// exactly as the TypeScript verifier reads them (src/machines/passkeyFixture.test.ts).
    #[derive(Deserialize)]
    struct Fixture {
        rp: FixtureRp,
        registration: FixtureCreation,
        assertion: FixtureAnswer,
    }
    #[derive(Deserialize)]
    struct FixtureRp {
        id: String,
        origin: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureCreation {
        challenge: String,
        credential_id: String,
        #[serde(rename = "clientDataJSON")]
        client_data_json: String,
        authenticator_data: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureAnswer {
        challenge: String,
        credential_id: String,
        #[serde(rename = "clientDataJSON")]
        client_data_json: String,
        authenticator_data: String,
        signature: String,
    }

    const FIXTURE_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/test-data/machine-passkey.json");

    #[test]
    fn the_committed_registration_and_answer_are_what_this_code_writes() {
        let fixture: Fixture = serde_json::from_str(&std::fs::read_to_string(FIXTURE_PATH).expect("run `cargo test writes_the_passkey_fixture -- --ignored` once")).unwrap();
        let (x, y) = (from_b64url(X).unwrap(), from_b64url(Y).unwrap());
        let creation = &fixture.registration;
        // Byte for byte what the builders write now, so a change to the layout fails here until the fixture is made again.
        assert_eq!(creation.authenticator_data, b64url(&machine_passkey::registration_data(&fixture.rp.id, &machine_passkey::credential_id(&x, &y), &x, &y)));
        assert_eq!(creation.credential_id, credential());
        assert_eq!(creation.client_data_json, b64url(machine_passkey::client_data(Ceremony::Create, &from_b64url(&creation.challenge).unwrap(), &fixture.rp.origin).as_bytes()));
        let answer = &fixture.assertion;
        assert_eq!(answer.credential_id, credential());
        assert_eq!(answer.authenticator_data, b64url(&machine_passkey::assertion_data(&fixture.rp.id)));
        let client = machine_passkey::client_data(Ceremony::Get, &from_b64url(&answer.challenge).unwrap(), &fixture.rp.origin);
        assert_eq!(answer.client_data_json, b64url(client.as_bytes()));
        #[cfg(target_os = "macos")]
        {
            let signed = machine_passkey::signed_bytes(&from_b64url(&answer.authenticator_data).unwrap(), &client);
            let raw: [u8; 64] = crate::remote_keys::der_to_raw(&from_b64url(&answer.signature).unwrap()).expect("DER");
            assert!(crate::remote_keys::relay_key::verify(X, Y, &signed, &raw), "the committed signature checks out against the key");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "writes test-data/machine-passkey.json; run it once, by hand, when the layout changes"]
    fn writes_the_passkey_fixture() {
        let t0 = Instant::now();
        let window = Mutex::new(Pairing::default());
        window.lock().unwrap().set(true, t0);
        let request = MakeRequest { challenge: b64url(&[0x42u8; 32]), ..make_request() };
        let reg = make_registration(&window, &Person::yes(), &request, || t0, || Ok(key())).unwrap();
        let doc = with_machine(Doc::default(), machine_with(1, |m| m.credential = credential())).unwrap();
        let answer = sign_assertion(&doc, &Person::yes(), &SignRequest { challenge: b64url(&[0x37u8; 32]), ..sign_request(&credential()) }, crate::remote_keys::relay_key::sign_der).unwrap();
        let text = serde_json::json!({
            "rp": { "id": "dev.manut.xyz", "origin": "https://dev.manut.xyz" },
            "registration": { "challenge": b64url(&[0x42u8; 32]), "credentialId": reg.credential_id, "clientDataJSON": reg.client_data_json, "authenticatorData": reg.authenticator_data },
            "assertion": { "challenge": b64url(&[0x37u8; 32]), "credentialId": answer.credential_id, "clientDataJSON": answer.client_data_json, "authenticatorData": answer.authenticator_data, "signature": answer.signature },
        });
        std::fs::write(FIXTURE_PATH, serde_json::to_string_pretty(&text).unwrap() + "\n").unwrap();
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn has_no_keychain_outside_macos_yet() {
        assert_eq!(read().map(|d| d.is_some()), Err("unavailable".to_string()));
        assert_eq!(change(Ok), Err("unavailable".to_string()));
        assert_eq!(spend("door"), Err("unavailable".to_string()));
        assert_eq!(make_passkey(&make_request()).map(|_| ()), Err("unavailable".to_string()));
        assert_eq!(sign_passkey(&sign_request("c")).map(|_| ()), Err("unavailable".to_string()));
    }

    #[cfg(target_os = "macos")]
    mod keychain {
        use super::super::{mac, parse, with_machine, with_road, without_machine, Road, ACCOUNT};
        use super::{machine, machine_with, sign_request, D};
        use crate::api_link::mac as session;
        use crate::api_link::mac::{read_item, write_item};
        use crate::api_link::scratch_keychain::scratch;
        use crate::machine_passkey::tests::Person;
        use crate::machine_passkey::Refusal;
        use crate::remote_keys::{der_to_raw, from_b64url, relay_key};

        const SESSION: &str = r#"{"v":1,"accessToken":"a-1"}"#;

        #[test]
        fn reads_nothing_until_a_machine_is_kept_and_keeps_its_own_item_beside_the_others() {
            let s = scratch("machine-keys");
            session::write(&s.keychain, SESSION).unwrap();
            write_item(&s.keychain, "remote", "{\"v\":1,\"host\":null,\"devices\":[]}").unwrap();
            assert!(mac::read(&s.keychain).unwrap().is_none());
            assert!(read_item(&s.keychain, ACCOUNT).unwrap().is_none(), "a read makes nothing");
            mac::change(&s.keychain, |doc| with_machine(doc, machine(1))).unwrap();
            let doc = parse(&read_item(&s.keychain, ACCOUNT).unwrap().unwrap()).unwrap();
            assert_eq!(doc.machines, vec![machine(1)]);
            assert_eq!(session::read(&s.keychain).unwrap().as_deref(), Some(SESSION));
            assert_eq!(read_item(&s.keychain, "remote").unwrap().unwrap().as_str(), "{\"v\":1,\"host\":null,\"devices\":[]}");
        }

        /// The page is never handed the passkey's private half: a script injected into the window could read every answer.
        #[test]
        fn hands_the_page_no_private_key() {
            let s = scratch("machine-keys-page");
            mac::change(&s.keychain, |doc| with_machine(doc, machine(1))).unwrap();
            let text = mac::read(&s.keychain).unwrap().expect("kept");
            assert!(!text.contains(D), "the passkey's private half reached the page");
            assert!(text.contains(&machine(1).k) && text.contains(&machine(1).token));
            // What was written does hold it: only the shell reads it back.
            assert!(read_item(&s.keychain, ACCOUNT).unwrap().unwrap().contains(D));
        }

        #[test]
        fn keeps_a_road_and_forgets_a_machine_with_its_k() {
            let s = scratch("machine-keys-forget");
            mac::change(&s.keychain, |doc| with_machine(doc, machine(1))).unwrap();
            mac::change(&s.keychain, |doc| with_machine(doc, machine(2))).unwrap();
            let road = Road { name: "mini.tail1.ts.net".into(), port: 47100 };
            mac::change(&s.keychain, |doc| with_road(doc, &machine(1).host, Some(road.clone()))).unwrap();
            assert!(mac::read(&s.keychain).unwrap().unwrap().contains("mini.tail1.ts.net"));
            mac::change(&s.keychain, |doc| Ok(without_machine(doc, &machine(1).host))).unwrap();
            let text = read_item(&s.keychain, ACCOUNT).unwrap().unwrap();
            assert!(!text.contains(&machine(1).k) && !text.contains(&machine(1).host), "K is gone from the item");
            assert!(text.contains(&machine(2).k));
            assert_eq!(mac::change(&s.keychain, |doc| with_road(doc, &machine(1).host, None)), Err("not_found"));
        }

        #[test]
        fn says_once_that_a_code_is_new_even_when_asked_at_the_same_time() {
            let s = scratch("machine-keys-spend");
            let keychain = &s.keychain;
            let fresh: Vec<bool> = std::thread::scope(|scope| {
                let tasks: Vec<_> = (0..6).map(|_| scope.spawn(move || mac::spend(keychain, "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D").unwrap())).collect();
                tasks.into_iter().map(|t| t.join().unwrap()).collect()
            });
            assert_eq!(fresh.iter().filter(|f| **f).count(), 1, "{fresh:?}");
            assert!(!mac::spend(keychain, "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D").unwrap());
            assert_eq!(mac::spend(keychain, "bad door!"), Err("invalid"));
        }

        #[test]
        fn treats_a_damaged_item_as_none_and_replaces_it_on_the_next_change() {
            let s = scratch("machine-keys-damaged");
            write_item(&s.keychain, ACCOUNT, "{\"v\":1,\"machines\":[{\"host\":\"x\"}]}").unwrap();
            assert!(mac::read(&s.keychain).unwrap().is_none());
            mac::change(&s.keychain, |doc| with_machine(doc, machine(1))).unwrap();
            assert!(mac::read(&s.keychain).unwrap().is_some());
        }

        #[test]
        fn changes_at_the_same_time_lose_none() {
            let s = scratch("machine-keys-race");
            let keychain = &s.keychain;
            std::thread::scope(|scope| {
                for n in 0..6u8 {
                    scope.spawn(move || mac::change(keychain, |doc| with_machine(doc, machine(n))).unwrap());
                }
            });
            assert_eq!(parse(&read_item(keychain, ACCOUNT).unwrap().unwrap()).unwrap().machines.len(), 6);
        }

        /// The key the shell makes and signs with, through Security, answers to the machine's own verification: the DER
        /// signature over the data and the client data's hash checks out against the public point the creation carried.
        #[test]
        fn makes_a_key_and_signs_with_it_through_the_keychains_signing() {
            let s = scratch("machine-keys-sign");
            let made = relay_key::make().unwrap();
            let credential = crate::remote_keys::b64url(&crate::machine_passkey::credential_id(&from_b64url(&made.x).unwrap(), &from_b64url(&made.y).unwrap()));
            mac::change(&s.keychain, |doc| with_machine(doc, machine_with(1, |m| { m.key = made.clone(); m.credential = credential.clone(); }))).unwrap();
            let person = Person::yes();
            let out = mac::sign(&s.keychain, &person, &sign_request(&credential)).unwrap();
            assert_eq!(person.shown.borrow().len(), 1);
            let auth = from_b64url(&out.authenticator_data).unwrap();
            let client = String::from_utf8(from_b64url(&out.client_data_json).unwrap().to_vec()).unwrap();
            let signed = crate::machine_passkey::signed_bytes(&auth, &client);
            let raw: [u8; 64] = der_to_raw(&from_b64url(&out.signature).unwrap()).expect("Security's DER");
            assert!(relay_key::verify(&made.x, &made.y, &signed, &raw));
            assert!(!relay_key::verify(&made.x, &made.y, b"another message", &raw));
            // Another machine's key does not verify it.
            assert!(!relay_key::verify(super::X, super::Y, &signed, &raw));
            // The person closing the sheet signs nothing; an unknown credential is not even asked.
            assert_eq!(mac::sign(&s.keychain, &Person::says(vec![Err(Refusal::Cancelled)]), &sign_request(&credential)), Err("cancelled"));
            let asked = Person::yes();
            assert_eq!(mac::sign(&s.keychain, &asked, &sign_request("nobody")), Err("not_found"));
            assert!(asked.shown.borrow().is_empty());
            // With nothing kept at all there is nothing to sign with.
            let empty = scratch("machine-keys-sign-empty");
            assert_eq!(mac::sign(&empty.keychain, &Person::yes(), &sign_request(&credential)).map(|_| ()), Err("not_found"));
        }
    }
}
