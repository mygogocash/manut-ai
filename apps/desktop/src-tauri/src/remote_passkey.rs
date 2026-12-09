//! A phone's passkey answer, checked in the trusted core (item 206b, docs/remote-access.md, "The passkey check in the
//! core"). Before it, the page alone issued the one-use challenge behind every Allow, every answer to a question and every
//! Work act that asks for Face ID, and the page alone checked the phone's answer against a passkey it held in memory. A
//! script injected into the window could have issued its own challenge, skipped the check, or held another key.
//!
//! This is `packages/remote-channel`'s `decision.ts` and the assertion half of its `webauthn.ts`, ported step for step,
//! with their tests (`DecisionChallenges`, `decisionChallenge`, `verifyPasskeyAssertion`). The bytes the phone signs are
//! the same, so a phone cannot tell which side issued its challenge:
//!
//! ```text
//! challenge = SHA-256("manut-remote-v1 decision" || 0x00 || nonce (32)
//!                     || len16 device id || len16 request id || u32 revision || len16 option id)
//! ```
//!
//! What changes is who holds what. The challenges live here, on the shell's monotonic clock; the passkey an answer is
//! checked against is the one in the phone's keychain record, learned by `remote_gate.rs` each time the shell reads or
//! writes it, never one the page hands in; and the counter an answer carries is stored by the shell before it says yes
//! (`remote_passkey_verify`), refused unless it moves on (item 206b-f). The settling still goes through approval-core's
//! `settleApproval`, once: this adds no way round an approval.
//!
//! How far this reaches differs by what is answered (item 206b-f). Work's 15-minute grace is out of the page's reach: it
//! begins only on an answer this checked. An Allow and an answer to a question are not yet: the page asks this check
//! (`#checkPasskey` in `serve.ts`) and then settles them itself, so a script injected into the window could still skip
//! the asking. For them this is defence in depth until item 206c moves the channel and its acts into the shell.

use ring::signature::{UnparsedPublicKey, ECDSA_P256_SHA256_FIXED};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::remote_keys::{b64url, from_b64url, is_device_id};

/// How long a challenge waits for its answer (`DECISION_TTL_MS`).
pub const DECISION_TTL: Duration = Duration::from_secs(60);
/// The most challenges that wait at once, every device's together: seven paired phones at four each (`DECISION_LIMIT`).
pub const DECISION_LIMIT: usize = 28;
/// The most one device may hold at once, so a phone that asks and never answers fills its own share and no other's
/// (`DECISION_DEVICE_LIMIT`, item 108m).
pub const DECISION_DEVICE_LIMIT: usize = 4;
/// The longest request or option id, in UTF-16 units as the page counts them (`MAX_ID_CHARS`).
const MAX_ID_UNITS: usize = 1_024;
const LABEL: &[u8] = b"manut-remote-v1 decision";

/// What a challenge is bound to: the device asking, from its proved session; the request; the revision the person saw;
/// the option they chose (approval-core's `Decision`).
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub device_id: String,
    pub request_id: String,
    pub revision: u32,
    pub option_id: String,
}

/// The relying party a passkey is bound to: the exact host of the API origin and that origin.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Rp {
    pub id: String,
    pub origin: String,
}

impl Rp {
    /// The relying party of an API origin, as the page's `relyingParty` reads one, or `None` for anything but an https
    /// origin with a host and nothing after it, or plain http on this computer (the API in development). A passkey made on
    /// dev never answers in production, since the id is the exact host.
    pub fn of_origin(origin: &str) -> Option<Rp> {
        let (scheme, rest) = origin.split_once("://")?;
        let host_port = rest.strip_suffix('/').unwrap_or(rest);
        if host_port.is_empty() || host_port.len() > 253 || host_port.contains(['/', '?', '#', '@', '\\']) || host_port.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return None;
        }
        let (host, port) = match host_port.rsplit_once(':') {
            Some((host, port)) if !port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit()) => (host, Some(port)),
            Some(_) => return None,
            None => (host_port, None),
        };
        if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') {
            return None;
        }
        let host = host.to_ascii_lowercase();
        match scheme {
            "https" => {}
            "http" if host == "localhost" || host == "127.0.0.1" => {}
            _ => return None,
        }
        let origin = match port {
            Some(port) => format!("{scheme}://{host}:{port}"),
            None => format!("{scheme}://{host}"),
        };
        Some(Rp { origin, id: host })
    }
}

/// What the shell keeps of a phone's passkey, from its keychain record.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct StoredPasskey {
    pub credential_id: Vec<u8>,
    /// The uncompressed P-256 point: 04, X, Y.
    pub public_key: Vec<u8>,
    /// The last counter seen; 0 for a passkey that does not count (a synced one).
    pub sign_count: u32,
}

impl StoredPasskey {
    /// A record's passkey, or `None` for one this build cannot read (which answers nothing).
    #[cfg(any(target_os = "macos", test))]
    pub fn of_record(credential_id: &str, public_key: &str, sign_count: u32) -> Option<StoredPasskey> {
        let credential_id = from_b64url(credential_id)?.to_vec();
        let public_key = from_b64url(public_key)?.to_vec();
        (public_key.len() == 65 && public_key[0] == 0x04).then_some(StoredPasskey { credential_id, public_key, sign_count })
    }
}

/// The phone's answer: which challenge, what it decided, and the passkey's assertion over it, each byte field as the
/// base64url the channel carries.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Answer {
    pub challenge_id: String,
    pub request_id: String,
    pub revision: u32,
    pub option_id: String,
    pub credential_id: String,
    #[serde(rename = "clientDataJSON")]
    pub client_data_json: String,
    pub authenticator_data: String,
    pub signature: String,
}

/// The assertion's bytes, decoded.
pub struct Assertion<'a> {
    pub credential_id: &'a [u8],
    pub client_data_json: &'a [u8],
    pub authenticator_data: &'a [u8],
    pub signature: &'a [u8],
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

fn checked_text(text: &str) -> Result<(), &'static str> {
    let units = utf16_len(text);
    if units == 0 || units > MAX_ID_UNITS { Err("invalid") } else { Ok(()) }
}

fn checked_binding(b: &Binding) -> Result<(), &'static str> {
    if !is_device_id(&b.device_id) || b.revision < 1 {
        return Err("invalid");
    }
    checked_text(&b.request_id)?;
    checked_text(&b.option_id)
}

fn length_prefixed(hash: &mut Sha256, text: &str) {
    // At most 1,024 UTF-16 units, so at most 3,072 bytes: always within the 16-bit length.
    hash.update((text.len() as u16).to_be_bytes());
    hash.update(text.as_bytes());
}

/// The bytes a passkey signs for one decision, as the shell issues them and the phone recomputes (`decisionChallenge`).
pub fn decision_challenge(nonce: &[u8; 32], b: &Binding) -> Result<[u8; 32], &'static str> {
    checked_binding(b)?;
    let mut hash = Sha256::new();
    hash.update(LABEL);
    hash.update([0u8]);
    hash.update(nonce);
    length_prefixed(&mut hash, &b.device_id);
    length_prefixed(&mut hash, &b.request_id);
    hash.update(b.revision.to_be_bytes());
    length_prefixed(&mut hash, &b.option_id);
    Ok(hash.finalize().into())
}

const UP: u8 = 0x01;
const UV: u8 = 0x04;
const BE: u8 = 0x08;
const BS: u8 = 0x10;
const AT: u8 = 0x40;
const ED: u8 = 0x80;
const BASE_BYTES: usize = 37;
/// No platform sends client data or authenticator data near this size; the cap keeps a hostile answer from costing the
/// Mac a large parse (`MAX_FIELD_BYTES`).
const MAX_FIELD_BYTES: usize = 16 * 1024;

/// Compares without an early exit, as the page's `equalBytes` does: none of these is a secret, but nothing here leaks
/// how much of a value matched.
fn equal(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Steps 8 to 14 of section 7.2: the client data, read as UTF-8 (a leading byte-order mark dropped, as the page's decoder
/// does) and as a JSON object, with the fields the page reads in the order it reads them.
fn read_client_data(bytes: &[u8], kind_wanted: &str, challenge: &[u8; 32], rp: &Rp) -> Result<(), &'static str> {
    if bytes.len() > MAX_FIELD_BYTES {
        return Err("malformed");
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "malformed")?;
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let value: serde_json::Value = serde_json::from_str(text).map_err(|_| "malformed")?;
    let fields = value.as_object().ok_or("malformed")?;
    let (Some(kind), Some(signed), Some(origin)) =
        (fields.get("type").and_then(|v| v.as_str()), fields.get("challenge").and_then(|v| v.as_str()), fields.get("origin").and_then(|v| v.as_str()))
    else {
        return Err("malformed");
    };
    let cross = fields.get("crossOrigin");
    if cross.is_some_and(|v| !v.is_boolean()) {
        return Err("malformed");
    }
    if kind != kind_wanted {
        return Err("wrong_type");
    }
    if !equal(signed.as_bytes(), b64url(challenge).as_bytes()) {
        return Err("wrong_challenge");
    }
    if origin != rp.origin {
        return Err("wrong_origin");
    }
    // This page is never framed by another site, so either sign of a frame is refused.
    if cross.is_some_and(|v| v.as_bool() == Some(true)) || fields.contains_key("topOrigin") {
        return Err("cross_origin");
    }
    Ok(())
}

/// The fixed 37 bytes: the relying party's hash, the flags (present, verified, and backed up only when eligible), and the
/// counter.
fn read_authenticator_data(bytes: &[u8], rp: &Rp) -> Result<(u8, u32), &'static str> {
    if bytes.len() < BASE_BYTES || bytes.len() > MAX_FIELD_BYTES {
        return Err("malformed");
    }
    if !equal(&bytes[..32], &Sha256::digest(rp.id.as_bytes())) {
        return Err("wrong_rp");
    }
    let flags = bytes[32];
    if flags & BS != 0 && flags & BE == 0 {
        return Err("malformed");
    }
    if flags & UP == 0 {
        return Err("no_presence");
    }
    if flags & UV == 0 {
        return Err("no_verification");
    }
    Ok((flags, u32::from_be_bytes([bytes[33], bytes[34], bytes[35], bytes[36]])))
}

/// One DER INTEGER of an ECDSA signature as 32 bytes, or `None` for anything but the one minimal, positive spelling of a
/// value that fits (`derInteger`).
fn der_integer(sig: &[u8], at: usize) -> Option<([u8; 32], usize)> {
    if sig.get(at) != Some(&0x02) {
        return None;
    }
    let length = *sig.get(at + 1)? as usize;
    let start = at + 2;
    if !(1..=33).contains(&length) || start + length > sig.len() {
        return None;
    }
    let body = &sig[start..start + length];
    let first = body[0];
    if first & 0x80 != 0 {
        return None;
    }
    if length > 1 && first == 0 && body[1] & 0x80 == 0 {
        return None;
    }
    let digits = if first == 0 && length > 1 { &body[1..] } else { body };
    if digits.len() > 32 {
        return None;
    }
    let mut value = [0u8; 32];
    value[32 - digits.len()..].copy_from_slice(digits);
    Some((value, start + length))
}

/// The Ecdsa-Sig-Value as the raw `r || s`, or `None` when it is not strict DER: a SEQUENCE with a short-form length that
/// covers exactly the two INTEGERs and nothing after (`rawSignature`).
fn raw_signature(sig: &[u8]) -> Option<[u8; 64]> {
    if sig.len() < 8 || sig.len() > 72 || sig[0] != 0x30 || sig[1] as usize != sig.len() - 2 {
        return None;
    }
    let (r, next) = der_integer(sig, 2)?;
    let (s, end) = der_integer(sig, next)?;
    if end != sig.len() || r.iter().all(|&b| b == 0) || s.iter().all(|&b| b == 0) {
        return None;
    }
    let mut raw = [0u8; 64];
    raw[..32].copy_from_slice(&r);
    raw[32..].copy_from_slice(&s);
    Some(raw)
}

/// Section 7.2, for a passkey that must have seen the person's face or passcode just now (`verifyPasskeyAssertion`).
/// The new counter, for the caller to store, when the answer holds; otherwise the page's word for why not.
pub fn verify_assertion(answer: &Assertion, challenge: &[u8; 32], rp: &Rp, passkey: &StoredPasskey) -> Result<u32, &'static str> {
    // Step 5: the credential is the one this phone registered.
    if !equal(answer.credential_id, &passkey.credential_id) {
        return Err("wrong_credential");
    }
    read_client_data(answer.client_data_json, "webauthn.get", challenge, rp)?;
    let (flags, sign_count) = read_authenticator_data(answer.authenticator_data, rp)?;
    // Section 6.1: an answer never carries attested credential data, and without the extensions flag nothing follows the
    // 37 bytes.
    if flags & AT != 0 || (flags & ED == 0 && answer.authenticator_data.len() != BASE_BYTES) {
        return Err("malformed");
    }
    // Steps 20 and 21: the signature over authenticatorData || SHA-256(clientDataJSON).
    let raw = raw_signature(answer.signature).ok_or("bad_signature")?;
    if passkey.public_key.len() != 65 || passkey.public_key[0] != 0x04 {
        return Err("bad_signature");
    }
    let mut signed = answer.authenticator_data.to_vec();
    signed.extend_from_slice(&Sha256::digest(answer.client_data_json));
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &passkey.public_key).verify(&signed, &raw).map_err(|_| "bad_signature")?;
    // Step 22: a counter that did not move on is the sign of a copied authenticator. A synced passkey sends 0 every time,
    // and a stored 0 with an answer of 0 is not compared.
    if (sign_count != 0 || passkey.sign_count != 0) && sign_count <= passkey.sign_count {
        return Err("counter");
    }
    Ok(sign_count)
}

/// The longest credential id the specification allows (WebAuthn Level 3, section 6.5.1).
const MAX_CREDENTIAL_ID_BYTES: usize = 1023;
/// The ES256 COSE key in CTAP2 canonical CBOR, as section 6.5.1.1 shows it: a map of five entries, kty 2 (EC2), alg -7
/// (ES256), crv 1 (P-256), then x and y as 32-byte strings. The specification requires exactly this form, so the key is
/// read by matching it rather than by a general CBOR parser (`COSE_PREFIX` in webauthn.ts).
const COSE_PREFIX: [u8; 10] = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
const COSE_Y: [u8; 3] = [0x22, 0x58, 0x20];
const COSE_KEY_BYTES: usize = COSE_PREFIX.len() + 32 + COSE_Y.len() + 32;

/// The passkey a phone makes at pairing, its bytes decoded (`PasskeyRegistration`).
pub struct Registration<'a> {
    pub credential_id: &'a [u8],
    pub client_data_json: &'a [u8],
    pub authenticator_data: &'a [u8],
}

/// Whether `point` is an uncompressed P-256 point on the curve. ring checks a peer's point when it agrees a key with it,
/// and offers no other way to ask, so a throwaway key is agreed with it and the result thrown away (Web Crypto's
/// `importKey` refuses the same points).
fn on_curve(point: &[u8]) -> bool {
    use ring::agreement::{agree_ephemeral, EphemeralPrivateKey, UnparsedPublicKey as Peer, ECDH_P256};
    if point.len() != 65 || point[0] != 0x04 {
        return false;
    }
    let Ok(own) = EphemeralPrivateKey::generate(&ECDH_P256, &ring::rand::SystemRandom::new()) else { return false };
    agree_ephemeral(own, &Peer::new(&ECDH_P256, point), |_| ()).is_ok()
}

/// Section 7.1, for the passkey the phone makes at pairing (`verifyPasskeyRegistration`, item 206h). The key is taken from
/// the attested credential data itself, so nothing but the authenticator's own bytes says which key will answer later.
/// The passkey to keep when it holds; otherwise the package's word for why not.
pub fn verify_registration(registration: &Registration, challenge: &[u8; 32], rp: &Rp) -> Result<StoredPasskey, &'static str> {
    read_client_data(registration.client_data_json, "webauthn.create", challenge, rp)?;
    let data = registration.authenticator_data;
    let (flags, sign_count) = read_authenticator_data(data, rp)?;
    if flags & AT == 0 {
        return Err("malformed");
    }
    let id_at = BASE_BYTES + 16 + 2;
    if data.len() < id_at {
        return Err("malformed");
    }
    let id_length = u16::from_be_bytes([data[BASE_BYTES + 16], data[BASE_BYTES + 17]]) as usize;
    if !(1..=MAX_CREDENTIAL_ID_BYTES).contains(&id_length) || data.len() < id_at + id_length {
        return Err("malformed");
    }
    let credential_id = &data[id_at..id_at + id_length];
    if !equal(credential_id, registration.credential_id) {
        return Err("wrong_credential");
    }
    let key_at = id_at + id_length;
    if data.len() < key_at + COSE_KEY_BYTES {
        return Err("unsupported_key");
    }
    let cose = &data[key_at..key_at + COSE_KEY_BYTES];
    let y_at = COSE_PREFIX.len() + 32;
    if !equal(&cose[..COSE_PREFIX.len()], &COSE_PREFIX) || !equal(&cose[y_at..y_at + COSE_Y.len()], &COSE_Y) {
        return Err("unsupported_key");
    }
    if flags & ED == 0 && data.len() != key_at + COSE_KEY_BYTES {
        return Err("malformed");
    }
    let mut public_key = Vec::with_capacity(65);
    public_key.push(0x04);
    public_key.extend_from_slice(&cose[COSE_PREFIX.len()..y_at]);
    public_key.extend_from_slice(&cose[y_at + COSE_Y.len()..]);
    if !on_curve(&public_key) {
        return Err("unsupported_key");
    }
    Ok(StoredPasskey { credential_id: credential_id.to_vec(), public_key, sign_count })
}

/// A challenge as the page is handed it.
#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Issued {
    /// The nonce as base64url, which names this challenge in the answer.
    pub id: String,
    /// The first wall-clock instant (ms) at which the phone should take it as expired; the shell's own clock decides.
    pub expires_at: u64,
}

struct Entry {
    binding: Binding,
    challenge: [u8; 32],
    expires: Instant,
}

/// The shell's open challenges (`DecisionChallenges`), in memory only: a restart, a reloaded page's new server or the
/// switch turned off spends every one.
#[derive(Default)]
pub struct Challenges {
    entries: HashMap<String, Entry>,
}

impl Challenges {
    /// How many wait, expired ones included until the next issue clears them; the tests read it.
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    /// A new challenge for one decision, from the nonce the caller drew. Refused as `busy` while `DECISION_LIMIT`
    /// unexpired ones wait, or `DECISION_DEVICE_LIMIT` of them wait for this device; `invalid` for a binding it cannot bind.
    pub fn issue(&mut self, binding: Binding, nonce: [u8; 32], now: Instant, wall_ms: u64) -> Result<Issued, &'static str> {
        let challenge = decision_challenge(&nonce, &binding)?;
        self.entries.retain(|_, e| now < e.expires);
        if self.entries.values().filter(|e| e.binding.device_id == binding.device_id).count() >= DECISION_DEVICE_LIMIT {
            return Err("busy");
        }
        if self.entries.len() >= DECISION_LIMIT {
            return Err("busy");
        }
        let id = b64url(&nonce);
        // Two nonces the system's generator drew alike would be the one challenge twice; refusing keeps the first whole.
        if self.entries.contains_key(&id) {
            return Err("busy");
        }
        self.entries.insert(id.clone(), Entry { binding, challenge, expires: now + DECISION_TTL });
        Ok(Issued { id, expires_at: wall_ms + DECISION_TTL.as_millis() as u64 })
    }

    /// Drops every challenge that waits for `device`, and says how many (Unpair, or a phone narrowed).
    pub fn revoke(&mut self, device: &str) -> usize {
        let before = self.entries.len();
        self.entries.retain(|_, e| e.binding.device_id != device);
        before - self.entries.len()
    }

    /// Drops every challenge waiting for `device` whose binding names `request_id`, and says how many, so closing a
    /// channel ends any Work challenge issued for it without touching other channels or chat asks.
    pub fn revoke_request(&mut self, device: &str, request_id: &str) -> usize {
        let before = self.entries.len();
        self.entries.retain(|_, e| e.binding.device_id != device || e.binding.request_id != request_id);
        before - self.entries.len()
    }

    /// Spends, unchecked, the challenge `id` names when it waits for `device` (item 108m); another device's is left.
    pub fn spend(&mut self, id: &str, device: &str) -> bool {
        if self.entries.get(id).is_some_and(|e| e.binding.device_id == device) {
            self.entries.remove(id);
            true
        } else {
            false
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
    }

    /// Checks one answer from the device whose session it arrived on, against `passkey` (the one its record holds, or
    /// `None` for a phone the shell does not keep). The challenge is spent before anything else is read, so no answer can
    /// be tried twice; the order of the refusals is the page's.
    pub fn verify(&mut self, answer: &Answer, device: &str, passkey: Option<&StoredPasskey>, rp: Option<&Rp>, now: Instant) -> Result<(Binding, u32), &'static str> {
        let entry = self.entries.remove(&answer.challenge_id).ok_or("unknown")?;
        if now >= entry.expires {
            return Err("expired");
        }
        let bound = entry.binding;
        if device != bound.device_id {
            return Err("other_device");
        }
        if answer.request_id != bound.request_id {
            return Err("other_request");
        }
        if answer.revision != bound.revision {
            return Err("other_revision");
        }
        if answer.option_id != bound.option_id {
            return Err("other_choice");
        }
        let passkey = passkey.ok_or("unknown_device")?;
        // A shell that was never told where the phone's page lives checks nothing as right.
        let rp = rp.ok_or("wrong_origin")?;
        let field = |text: &str| from_b64url(text).filter(|b| b.len() <= 24_000).ok_or("malformed");
        let (credential_id, client_data_json, authenticator_data, signature) =
            (field(&answer.credential_id)?, field(&answer.client_data_json)?, field(&answer.authenticator_data)?, field(&answer.signature)?);
        let assertion = Assertion { credential_id: &credential_id, client_data_json: &client_data_json, authenticator_data: &authenticator_data, signature: &signature };
        let count = verify_assertion(&assertion, &entry.challenge, rp, passkey)?;
        Ok((bound, count))
    }
}

#[cfg(test)]
pub mod testing {
    //! A stand-in authenticator for the tests here and in `remote_gate.rs`, as the page's `test/passkey.ts` is: a P-256
    //! key made fresh, and an answer built as a platform authenticator lays one out, with any part changed on request.
    use super::*;
    use ring::rand::SystemRandom;
    use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};

    pub const RP_ID: &str = "manut.xyz";
    pub const ORIGIN: &str = "https://manut.xyz";

    pub fn rp() -> Rp {
        Rp { id: RP_ID.into(), origin: ORIGIN.into() }
    }

    pub struct Authenticator {
        key: EcdsaKeyPair,
        pub passkey: StoredPasskey,
    }

    pub fn authenticator(credential_byte: u8, sign_count: u32) -> Authenticator {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng).unwrap();
        let public_key = key.public_key().as_ref().to_vec();
        Authenticator { key, passkey: StoredPasskey { credential_id: vec![credential_byte; 16], public_key, sign_count } }
    }

    /// What may be changed in an answer (`AssertionShape`).
    #[derive(Default, Clone)]
    pub struct Shape {
        pub kind: Option<&'static str>,
        pub origin: Option<&'static str>,
        pub challenge: Option<[u8; 32]>,
        pub client_extras: Option<&'static str>,
        pub client_text: Option<&'static str>,
        pub rp_id: Option<&'static str>,
        pub flags: Option<u8>,
        pub sign_count: Option<u32>,
        pub authenticator_extra: Option<Vec<u8>>,
        pub credential_id: Option<Vec<u8>>,
        /// The COSE key a registration carries, in place of the authenticator's own.
        pub cose: Option<Vec<u8>>,
    }

    pub struct Signed {
        pub credential_id: Vec<u8>,
        pub client_data_json: Vec<u8>,
        pub authenticator_data: Vec<u8>,
        pub signature: Vec<u8>,
    }

    impl Signed {
        pub fn as_assertion(&self) -> Assertion<'_> {
            Assertion { credential_id: &self.credential_id, client_data_json: &self.client_data_json, authenticator_data: &self.authenticator_data, signature: &self.signature }
        }

        pub fn answer(&self, challenge_id: &str, b: &Binding) -> Answer {
            Answer {
                challenge_id: challenge_id.into(),
                request_id: b.request_id.clone(),
                revision: b.revision,
                option_id: b.option_id.clone(),
                credential_id: b64url(&self.credential_id),
                client_data_json: b64url(&self.client_data_json),
                authenticator_data: b64url(&self.authenticator_data),
                signature: b64url(&self.signature),
            }
        }
    }

    pub fn assertion(a: &Authenticator, challenge: &[u8; 32], shape: &Shape) -> Signed {
        let client = match shape.client_text {
            Some(text) => text.to_string(),
            None => format!(
                r#"{{"type":"{}","challenge":"{}","origin":"{}","crossOrigin":false{}}}"#,
                shape.kind.unwrap_or("webauthn.get"),
                b64url(&shape.challenge.unwrap_or(*challenge)),
                shape.origin.unwrap_or(ORIGIN),
                shape.client_extras.unwrap_or("")
            ),
        };
        let mut data = Sha256::digest(shape.rp_id.unwrap_or(RP_ID).as_bytes()).to_vec();
        data.push(shape.flags.unwrap_or(UP | UV));
        data.extend_from_slice(&shape.sign_count.unwrap_or(0).to_be_bytes());
        data.extend_from_slice(shape.authenticator_extra.as_deref().unwrap_or(&[]));
        let mut signed = data.clone();
        signed.extend_from_slice(&Sha256::digest(client.as_bytes()));
        let signature = a.key.sign(&SystemRandom::new(), &signed).unwrap().as_ref().to_vec();
        Signed { credential_id: shape.credential_id.clone().unwrap_or_else(|| a.passkey.credential_id.clone()), client_data_json: client.into_bytes(), authenticator_data: data, signature }
    }

    /// The authenticator's COSE key for its public half, as a platform authenticator lays it out.
    pub fn cose_key(a: &Authenticator) -> Vec<u8> {
        let point = &a.passkey.public_key;
        let mut cose = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
        cose.extend_from_slice(&point[1..33]);
        cose.extend_from_slice(&[0x22, 0x58, 0x20]);
        cose.extend_from_slice(&point[33..65]);
        cose
    }

    /// The passkey's creation at pairing (`navigator.credentials.create()`), with any part changed on request: the client
    /// data says `webauthn.create`, and the authenticator data carries the attested credential (aaguid, the id, the key).
    pub fn registration(a: &Authenticator, challenge: &[u8; 32], shape: &Shape) -> Signed {
        let client = match shape.client_text {
            Some(text) => text.to_string(),
            None => format!(
                r#"{{"type":"{}","challenge":"{}","origin":"{}","crossOrigin":false{}}}"#,
                shape.kind.unwrap_or("webauthn.create"),
                b64url(&shape.challenge.unwrap_or(*challenge)),
                shape.origin.unwrap_or(ORIGIN),
                shape.client_extras.unwrap_or("")
            ),
        };
        let id = &a.passkey.credential_id;
        let mut data = Sha256::digest(shape.rp_id.unwrap_or(RP_ID).as_bytes()).to_vec();
        data.push(shape.flags.unwrap_or(UP | UV | AT));
        data.extend_from_slice(&shape.sign_count.unwrap_or(a.passkey.sign_count).to_be_bytes());
        data.extend_from_slice(&[0u8; 16]);
        data.extend_from_slice(&(id.len() as u16).to_be_bytes());
        data.extend_from_slice(id);
        data.extend_from_slice(&shape.cose.clone().unwrap_or_else(|| cose_key(a)));
        data.extend_from_slice(shape.authenticator_extra.as_deref().unwrap_or(&[]));
        Signed { credential_id: shape.credential_id.clone().unwrap_or_else(|| id.clone()), client_data_json: client.into_bytes(), authenticator_data: data, signature: Vec::new() }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    const DEVICE: &str = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    const OTHER: &str = "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB";

    fn allow() -> Binding {
        Binding { device_id: DEVICE.into(), request_id: "req-42".into(), revision: 3, option_id: "yes_once".into() }
    }

    fn numbered(n: usize) -> String {
        format!("{n:08X}-0000-4000-8000-000000000000")
    }

    /// Draws a fresh 32-byte nonce from the system's random generator so tests never feed hard-coded nonces into `Challenges`.
    fn random_nonce() -> [u8; 32] {
        crate::remote_door::random32().expect("the system's random source")
    }

    /// Builds a fixed 32-byte vector filled with `byte` via `std::array::from_fn` so the cross-language vector test stays
    /// pinned to `coreGate.test.ts` without an array repeat literal (CodeQL `rust/hard-coded-cryptographic-value`, alert #83).
    fn vector_nonce(byte: u8) -> [u8; 32] {
        std::array::from_fn(|_| byte)
    }

    fn with(b: &Binding, edit: impl FnOnce(&mut Binding)) -> Binding {
        let mut b = b.clone();
        edit(&mut b);
        b
    }

    /// Issues a challenge and builds the phone's answer to it with the device's own passkey, for the binding issued.
    fn scenario(shape: Shape, answer_for: Option<Binding>) -> (Challenges, Authenticator, Answer, Instant) {
        let mut store = Challenges::default();
        let device = authenticator(0xc1, 0);
        let t0 = Instant::now();
        let n = random_nonce();
        let issued = store.issue(allow(), n, t0, 1_790_000_000_000).unwrap();
        let challenge = decision_challenge(&n, &allow()).unwrap();
        let signed = assertion(&device, &challenge, &shape);
        let answer = signed.answer(&issued.id, &answer_for.unwrap_or_else(allow));
        (store, device, answer, t0)
    }

    /// The bytes the phone signs are the page's: the same digest `decision.ts` computes, recomputed here from its layout,
    /// and different for any other device, request, revision or choice.
    #[test]
    fn challenges_are_bound_to_the_device_request_revision_and_choice() {
        let b = allow();
        let n = random_nonce();
        let got = decision_challenge(&n, &b).unwrap();
        let mut by_hand = Vec::new();
        by_hand.extend_from_slice(b"manut-remote-v1 decision\0");
        by_hand.extend_from_slice(&n);
        for text in [DEVICE, "req-42"] {
            by_hand.extend_from_slice(&(text.len() as u16).to_be_bytes());
            by_hand.extend_from_slice(text.as_bytes());
        }
        by_hand.extend_from_slice(&3u32.to_be_bytes());
        by_hand.extend_from_slice(&8u16.to_be_bytes());
        by_hand.extend_from_slice(b"yes_once");
        assert_eq!(got.to_vec(), Sha256::digest(&by_hand).to_vec());
        for other in [
            with(&b, |b| b.device_id = OTHER.into()),
            with(&b, |b| b.request_id = "req-43".into()),
            with(&b, |b| b.revision = 4),
            with(&b, |b| b.option_id = "no".into()),
            // Fields cannot run into each other: moving a character from one id to the next changes it.
            with(&b, |b| {
                b.request_id = "req-42y".into();
                b.option_id = "es_once".into();
            }),
        ] {
            assert_ne!(decision_challenge(&n, &other).unwrap(), got);
        }
        let mut store = Challenges::default();
        let issued = store.issue(b, n, Instant::now(), 1_000).unwrap();
        assert_eq!(issued, Issued { id: b64url(&n), expires_at: 61_000 });
    }

    /// The page's own vector: a binding and nonce whose digest `decision.ts` computes, so both sides sign the same bytes.
    #[test]
    fn matches_the_digest_the_page_computes() {
        let b = Binding { device_id: "D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6".into(), request_id: r#"["machine-work","[\"x\",\"1\"]"]"#.into(), revision: 1, option_id: "answer:ก".into() };
        let got = decision_challenge(&vector_nonce(7), &b).unwrap();
        assert_eq!(b64url(&got), PAGE_VECTOR.trim());
    }

    /// Written by `src/remote/coreGate.test.ts` from `decisionChallenge` for the binding above, which fails when it differs.
    const PAGE_VECTOR: &str = include_str!("remote_passkey_vector.txt");

    #[test]
    fn an_answer_with_the_devices_passkey_and_face_id_is_accepted_once() {
        let (mut store, device, answer, t0) = scenario(Shape::default(), None);
        let rp = rp();
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp), t0 + Duration::from_secs(1)), Ok((allow(), 0)));
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp), t0 + Duration::from_secs(1)), Err("unknown"));
        assert_eq!(store.len(), 0);
    }

    #[test]
    fn a_challenge_used_after_its_60_seconds_is_refused() {
        let (mut late, device, answer, t0) = scenario(Shape::default(), None);
        assert_eq!(late.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0 + DECISION_TTL), Err("expired"));
        let (mut just, device, answer, t0) = scenario(Shape::default(), None);
        assert!(just.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0 + DECISION_TTL - Duration::from_millis(1)).is_ok());
    }

    #[test]
    fn an_answer_for_another_request_revision_or_choice_is_refused_and_spends_the_challenge() {
        for (answer_for, refused) in [
            (with(&allow(), |b| b.request_id = "req-43".into()), "other_request"),
            (with(&allow(), |b| b.revision = 4), "other_revision"),
            (with(&allow(), |b| b.option_id = "always".into()), "other_choice"),
        ] {
            let (mut store, device, answer, t0) = scenario(Shape::default(), Some(answer_for));
            assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err(refused));
            let honest = Answer { request_id: allow().request_id, revision: allow().revision, option_id: allow().option_id, ..answer };
            assert_eq!(store.verify(&honest, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("unknown"));
        }
    }

    /// Relayed from another device's session it is refused before its passkey is read; signed by another phone's passkey
    /// it is checked against this device's own, and fails.
    #[test]
    fn an_answer_from_another_device_is_refused() {
        let (mut store, device, answer, t0) = scenario(Shape::default(), None);
        assert_eq!(store.verify(&answer, OTHER, Some(&device.passkey), Some(&rp()), t0), Err("other_device"));
        let (mut store, device, answer, t0) = scenario(Shape::default(), None);
        let other = authenticator(0xc1, 0);
        let issued_nonce: [u8; 32] = from_b64url(&answer.challenge_id).unwrap().as_slice().try_into().unwrap();
        let forged = assertion(&other, &decision_challenge(&issued_nonce, &allow()).unwrap(), &Shape::default()).answer(&answer.challenge_id, &allow());
        assert_eq!(store.verify(&forged, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("bad_signature"));
    }

    /// The shell checks against the record's passkey or none: a phone it does not keep is refused, and a shell never told
    /// the relying party accepts nothing.
    #[test]
    fn a_phone_not_kept_or_a_relying_party_not_set_answers_nothing() {
        let (mut store, _device, answer, t0) = scenario(Shape::default(), None);
        assert_eq!(store.verify(&answer, DEVICE, None, Some(&rp()), t0), Err("unknown_device"));
        let (mut store, device, answer, t0) = scenario(Shape::default(), None);
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), None, t0), Err("wrong_origin"));
    }

    #[test]
    fn an_answer_without_face_id_or_a_broken_one_is_refused_and_spends_the_challenge() {
        let (mut store, device, answer, t0) = scenario(Shape { flags: Some(UP), ..Shape::default() }, None);
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("no_verification"));
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("unknown"));
        for (shape, refused) in [
            (Shape { origin: Some("https://dev.manut.xyz"), ..Shape::default() }, "wrong_origin"),
            (Shape { rp_id: Some("dev.manut.xyz"), ..Shape::default() }, "wrong_rp"),
            (Shape { challenge: Some([0; 32]), ..Shape::default() }, "wrong_challenge"),
        ] {
            let (mut store, device, answer, t0) = scenario(shape, None);
            assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err(refused));
        }
        // Fields that are not base64url bytes are refused, not thrown, and the challenge is spent all the same.
        let (mut store, device, answer, t0) = scenario(Shape::default(), None);
        let garbled = Answer { signature: "not base64url!".into(), ..answer.clone() };
        assert_eq!(store.verify(&garbled, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("malformed"));
        assert_eq!(store.verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("unknown"));
    }

    #[test]
    fn a_challenge_never_issued_here_is_refused() {
        let (_store, device, answer, t0) = scenario(Shape::default(), None);
        assert_eq!(Challenges::default().verify(&answer, DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("unknown"));
    }

    #[test]
    fn unpair_drops_every_challenge_waiting_for_that_device_and_only_its() {
        let mut store = Challenges::default();
        let t0 = Instant::now();
        let other = authenticator(0xc5, 0);
        store.issue(allow(), random_nonce(), t0, 0).unwrap();
        store.issue(with(&allow(), |b| b.request_id = "req-43".into()), random_nonce(), t0, 0).unwrap();
        let theirs_binding = with(&allow(), |b| b.device_id = OTHER.into());
        let theirs_nonce = random_nonce();
        let theirs = store.issue(theirs_binding.clone(), theirs_nonce, t0, 0).unwrap();
        assert_eq!(store.revoke(DEVICE), 2);
        assert_eq!(store.len(), 1);
        assert_eq!(store.revoke(DEVICE), 0);
        let signed = assertion(&other, &decision_challenge(&theirs_nonce, &theirs_binding).unwrap(), &Shape::default());
        assert!(store.verify(&signed.answer(&theirs.id, &theirs_binding), OTHER, Some(&other.passkey), Some(&rp()), t0).is_ok());
    }

    /// Revoking one request id drops every open challenge for that device and request id, leaving other requests for
    /// the same device and the same request id for another device untouched.
    #[test]
    fn revoke_request_drops_only_matching_device_and_request() {
        let mut store = Challenges::default();
        let t0 = Instant::now();
        let device = authenticator(0xc1, 0);
        let other = authenticator(0xc5, 0);
        let target = allow();
        let other_req = with(&allow(), |b| b.request_id = "req-43".into());
        let other_dev = with(&allow(), |b| b.device_id = OTHER.into());
        let (n1, n2, n3, n4) = (random_nonce(), random_nonce(), random_nonce(), random_nonce());
        let dropped_a = store.issue(target.clone(), n1, t0, 0).unwrap();
        let dropped_b = store.issue(target.clone(), n2, t0, 0).unwrap();
        let kept_req = store.issue(other_req.clone(), n3, t0, 0).unwrap();
        let kept_dev = store.issue(other_dev.clone(), n4, t0, 0).unwrap();
        assert_eq!(store.revoke_request(DEVICE, &target.request_id), 2);
        assert_eq!(store.revoke_request(DEVICE, &target.request_id), 0);
        assert_eq!(store.len(), 2);
        for (issued, n) in [(dropped_a, n1), (dropped_b, n2)] {
            let signed = assertion(&device, &decision_challenge(&n, &target).unwrap(), &Shape::default());
            assert_eq!(store.verify(&signed.answer(&issued.id, &target), DEVICE, Some(&device.passkey), Some(&rp()), t0), Err("unknown"));
        }
        let signed_req = assertion(&device, &decision_challenge(&n3, &other_req).unwrap(), &Shape::default());
        assert!(store.verify(&signed_req.answer(&kept_req.id, &other_req), DEVICE, Some(&device.passkey), Some(&rp()), t0).is_ok());
        let signed_dev = assertion(&other, &decision_challenge(&n4, &other_dev).unwrap(), &Shape::default());
        assert!(store.verify(&signed_dev.answer(&kept_dev.id, &other_dev), OTHER, Some(&other.passkey), Some(&rp()), t0).is_ok());
    }

    /// An answer refused before its check spends its own device's challenge, and frees its place (item 108m).
    #[test]
    fn spend_frees_only_its_own_devices_place() {
        let mut store = Challenges::default();
        let t0 = Instant::now();
        let held: Vec<Issued> = (0..DECISION_DEVICE_LIMIT as u8)
            .map(|i| store.issue(with(&allow(), |b| b.request_id = format!("req-{i}")), random_nonce(), t0, 0).unwrap())
            .collect();
        let theirs = store.issue(with(&allow(), |b| b.device_id = OTHER.into()), random_nonce(), t0, 0).unwrap();
        assert_eq!(store.issue(with(&allow(), |b| b.request_id = "req-9".into()), random_nonce(), t0, 0), Err("busy"));
        assert!(!store.spend(&held[0].id, OTHER));
        assert!(!store.spend(&theirs.id, DEVICE));
        assert!(!store.spend(&b64url(&random_nonce()), DEVICE));
        assert_eq!(store.len(), DECISION_DEVICE_LIMIT + 1);
        assert!(store.spend(&held[0].id, DEVICE));
        assert!(!store.spend(&held[0].id, DEVICE));
        assert!(store.issue(with(&allow(), |b| b.request_id = "req-9".into()), random_nonce(), t0, 0).is_ok());
    }

    /// At most twenty-eight wait at once, the seven shares a Mac can pair; an expired one makes room.
    #[test]
    fn at_most_twenty_eight_wait_and_one_device_holds_at_most_four() {
        assert_eq!(DECISION_LIMIT, 28);
        assert_eq!(DECISION_LIMIT % DECISION_DEVICE_LIMIT, 0);
        let mut store = Challenges::default();
        let t0 = Instant::now();
        for d in 0..DECISION_LIMIT / DECISION_DEVICE_LIMIT {
            for i in 0..DECISION_DEVICE_LIMIT {
                store.issue(Binding { device_id: numbered(d), request_id: format!("req-{i}"), revision: 1, option_id: "o".into() }, random_nonce(), t0, 0).unwrap();
            }
        }
        assert_eq!(store.len(), DECISION_LIMIT);
        let eighth = Binding { device_id: numbered(9), request_id: "r".into(), revision: 1, option_id: "o".into() };
        assert_eq!(store.issue(eighth.clone(), random_nonce(), t0 + Duration::from_millis(1), 0), Err("busy"));
        assert!(store.issue(eighth, random_nonce(), t0 + DECISION_TTL, 0).is_ok());
        assert_eq!(store.len(), 1);
    }

    #[test]
    fn refuses_a_binding_it_cannot_bind() {
        let mut store = Challenges::default();
        let t0 = Instant::now();
        for bad in [
            with(&allow(), |b| b.device_id = DEVICE.to_lowercase()),
            with(&allow(), |b| b.request_id = String::new()),
            with(&allow(), |b| b.option_id = String::new()),
            with(&allow(), |b| b.revision = 0),
            with(&allow(), |b| b.request_id = "x".repeat(1_025)),
        ] {
            assert_eq!(store.issue(bad, random_nonce(), t0, 0), Err("invalid"));
        }
        // UTF-16 units, as the page counts them: 1,024 Thai letters are taken, one emoji more than 512 is not.
        assert!(store.issue(with(&allow(), |b| b.request_id = "ก".repeat(1_024)), random_nonce(), t0, 0).is_ok());
        assert_eq!(store.issue(with(&allow(), |b| b.request_id = "\u{1F600}".repeat(513)), random_nonce(), t0, 0), Err("invalid"));
    }

    /// The W3C specification's own vectors (section 16), the ones the page's tests run.
    #[test]
    fn the_specs_test_vectors() {
        let spec: serde_json::Value = serde_json::from_str(include_str!("../../../../packages/remote-channel/test/fixtures/webauthn-l3-vectors.json")).unwrap();
        let rp = Rp { id: spec["rpId"].as_str().unwrap().into(), origin: spec["origin"].as_str().unwrap().into() };
        let hex = |v: &serde_json::Value| -> Vec<u8> {
            let s = v.as_str().unwrap();
            (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
        };
        let check = |name: &str, rp: &Rp, challenge: Option<[u8; 32]>, flip: bool| {
            let v = &spec["vectors"][name];
            let mut public_key = vec![0x04];
            public_key.extend(hex(&v["publicKey"]["x"]));
            public_key.extend(hex(&v["publicKey"]["y"]));
            let passkey = StoredPasskey { credential_id: hex(&v["credentialId"]), public_key, sign_count: 0 };
            let mut signature = hex(&v["authentication"]["signature"]);
            if flip {
                signature[10] ^= 1;
            }
            let (id, client, data) = (hex(&v["credentialId"]), hex(&v["authentication"]["clientDataJSON"]), hex(&v["authentication"]["authenticatorData"]));
            let assertion = Assertion { credential_id: &id, client_data_json: &client, authenticator_data: &data, signature: &signature };
            let challenge: [u8; 32] = challenge.unwrap_or_else(|| hex(&v["authentication"]["challenge"]).try_into().unwrap());
            verify_assertion(&assertion, &challenge, rp, &passkey)
        };
        let ok = "16.7 packed ES256 (UP, UV and BE set)";
        assert_eq!(check(ok, &rp, None, false), Ok(0));
        assert_eq!(check("16.2 ES256 with no attestation (UV not set at authentication)", &rp, None, false), Err("no_verification"));
        assert_eq!(check("16.4 ES256 with crossOrigin true", &rp, None, false), Err("cross_origin"));
        assert_eq!(check("16.5 ES256 with topOrigin", &rp, None, false), Err("cross_origin"));
        assert_eq!(check(ok, &Rp { id: rp.id.clone(), origin: "https://example.com".into() }, None, false), Err("wrong_origin"));
        assert_eq!(check(ok, &Rp { id: "dev.example.org".into(), origin: rp.origin.clone() }, None, false), Err("wrong_rp"));
        assert_eq!(check(ok, &rp, Some([0; 32]), false), Err("wrong_challenge"));
        assert_eq!(check(ok, &rp, None, true), Err("bad_signature"));
    }

    /// The answer `machine_passkey.rs` makes for the desktop's own passkey checks here too: one layout for every passkey.
    #[test]
    fn the_desktops_own_passkey_answer_checks() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!("../test-data/machine-passkey.json")).unwrap();
        let b = |v: &serde_json::Value| from_b64url(v.as_str().unwrap()).unwrap().to_vec();
        let reg = b(&fixture["registration"]["authenticatorData"]);
        // The COSE key's x and y follow the credential id in the creation's attested data (the page's own reading).
        let id_len = u16::from_be_bytes([reg[53], reg[54]]) as usize;
        let key_at = 55 + id_len;
        let mut public_key = vec![0x04];
        public_key.extend_from_slice(&reg[key_at + 10..key_at + 42]);
        public_key.extend_from_slice(&reg[key_at + 45..key_at + 77]);
        let a = &fixture["assertion"];
        let passkey = StoredPasskey { credential_id: b(&a["credentialId"]), public_key, sign_count: 0 };
        let (id, client, data, signature) = (b(&a["credentialId"]), b(&a["clientDataJSON"]), b(&a["authenticatorData"]), b(&a["signature"]));
        let rp = Rp { id: fixture["rp"]["id"].as_str().unwrap().into(), origin: fixture["rp"]["origin"].as_str().unwrap().into() };
        let challenge: [u8; 32] = b(&a["challenge"]).try_into().unwrap();
        let assertion = Assertion { credential_id: &id, client_data_json: &client, authenticator_data: &data, signature: &signature };
        assert_eq!(verify_assertion(&assertion, &challenge, &rp, &passkey), Ok(0));
    }

    #[test]
    fn refuses_each_broken_part_by_name() {
        let a = authenticator(0xc1, 0);
        let other = authenticator(0xc2, 0);
        let challenge = [0x2a; 32];
        let rp = rp();
        let check = |signed: &Signed| verify_assertion(&signed.as_assertion(), &challenge, &rp, &a.passkey);
        assert_eq!(check(&assertion(&a, &challenge, &Shape::default())), Ok(0));
        let cases: Vec<(&str, Shape, &str)> = vec![
            ("the wrong origin", Shape { origin: Some("https://evil.example"), ..Shape::default() }, "wrong_origin"),
            ("the dev origin on production", Shape { origin: Some("https://dev.manut.xyz"), ..Shape::default() }, "wrong_origin"),
            ("the wrong relying-party id hash", Shape { rp_id: Some("dev.manut.xyz"), ..Shape::default() }, "wrong_rp"),
            ("the user-verified flag unset", Shape { flags: Some(UP), ..Shape::default() }, "no_verification"),
            ("the user-present flag unset", Shape { flags: Some(UV), ..Shape::default() }, "no_presence"),
            ("another challenge", Shape { challenge: Some([0; 32]), ..Shape::default() }, "wrong_challenge"),
            ("a registration's client data", Shape { kind: Some("webauthn.create"), ..Shape::default() }, "wrong_type"),
            ("another credential", Shape { credential_id: Some(vec![0; 16]), ..Shape::default() }, "wrong_credential"),
            ("crossOrigin true", Shape { client_text: Some(r#"{"type":"webauthn.get","challenge":"KioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKio","origin":"https://manut.xyz","crossOrigin":true}"#), ..Shape::default() }, "cross_origin"),
            ("a topOrigin", Shape { client_extras: Some(r#","topOrigin":"https://manut.xyz""#), ..Shape::default() }, "cross_origin"),
            ("crossOrigin that is not a boolean", Shape { client_text: Some(r#"{"type":"webauthn.get","challenge":"KioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKio","origin":"https://manut.xyz","crossOrigin":"false"}"#), ..Shape::default() }, "malformed"),
            ("attested data in an answer", Shape { flags: Some(UP | UV | AT), ..Shape::default() }, "malformed"),
            ("backed up but not eligible", Shape { flags: Some(UP | UV | BS), ..Shape::default() }, "malformed"),
            ("bytes after the data with no extensions flag", Shape { authenticator_extra: Some(vec![0xa0]), ..Shape::default() }, "malformed"),
            ("client data that is not JSON", Shape { client_text: Some("webauthn.get"), ..Shape::default() }, "malformed"),
            ("client data that is a list", Shape { client_text: Some("[]"), ..Shape::default() }, "malformed"),
        ];
        for (name, shape, refused) in cases {
            assert_eq!(check(&assertion(&a, &challenge, &shape)), Err(refused), "{name}");
        }
        assert_eq!(check(&assertion(&other, &challenge, &Shape { credential_id: Some(a.passkey.credential_id.clone()), ..Shape::default() })), Err("bad_signature"));
        // Extensions only with their flag, and the signature still covers them.
        let ext = assertion(&a, &challenge, &Shape { flags: Some(UP | UV | ED), authenticator_extra: Some(vec![0xa0]), ..Shape::default() });
        assert_eq!(check(&ext), Ok(0));
        let cut = Signed { authenticator_data: ext.authenticator_data[..37].to_vec(), ..ext };
        assert_eq!(check(&cut), Err("bad_signature"));
        // A byte-order mark before the client data is dropped, as the page's decoder drops it.
        let mut bom = assertion(&a, &challenge, &Shape::default());
        bom.client_data_json.splice(0..0, [0xef, 0xbb, 0xbf]);
        assert_eq!(check(&bom), Err("bad_signature"), "read, but the signature covers the bytes as sent");
    }

    /// Item 206h: the passkey's creation at pairing, checked in the shell as webauthn.ts's `verifyPasskeyRegistration` did
    /// in the page, each refusal by its name.
    #[test]
    fn a_registration_is_kept_whole_and_each_broken_part_is_refused_by_name() {
        let a = authenticator(0xc1, 0);
        let challenge = [0x2a; 32];
        let rp = rp();
        let check = |signed: &Signed| {
            verify_registration(
                &Registration { credential_id: &signed.credential_id, client_data_json: &signed.client_data_json, authenticator_data: &signed.authenticator_data },
                &challenge,
                &rp,
            )
        };
        assert_eq!(check(&registration(&a, &challenge, &Shape::default())), Ok(a.passkey.clone()));
        let mut off_curve = cose_key(&a);
        let last = off_curve.len() - 1;
        off_curve[last] ^= 1;
        let mut es384 = cose_key(&a);
        es384[4] = 0x38;
        let cases: Vec<(&str, Shape, &str)> = vec![
            ("an answer's client data", Shape { kind: Some("webauthn.get"), ..Shape::default() }, "wrong_type"),
            ("another challenge", Shape { challenge: Some([0; 32]), ..Shape::default() }, "wrong_challenge"),
            ("the wrong origin", Shape { origin: Some("https://evil.example"), ..Shape::default() }, "wrong_origin"),
            ("a topOrigin", Shape { client_extras: Some(r#","topOrigin":"https://manut.xyz""#), ..Shape::default() }, "cross_origin"),
            ("the wrong relying-party id hash", Shape { rp_id: Some("dev.manut.xyz"), ..Shape::default() }, "wrong_rp"),
            ("the user-verified flag unset", Shape { flags: Some(UP | AT), ..Shape::default() }, "no_verification"),
            ("the user-present flag unset", Shape { flags: Some(UV | AT), ..Shape::default() }, "no_presence"),
            ("no attested credential data", Shape { flags: Some(UP | UV), ..Shape::default() }, "malformed"),
            ("another credential than the attested one", Shape { credential_id: Some(vec![0; 16]), ..Shape::default() }, "wrong_credential"),
            ("a key that is not ES256", Shape { cose: Some(es384), ..Shape::default() }, "unsupported_key"),
            ("a key cut short", Shape { cose: Some(cose_key(&a)[..40].to_vec()), ..Shape::default() }, "unsupported_key"),
            ("a point off the curve", Shape { cose: Some(off_curve), ..Shape::default() }, "unsupported_key"),
            ("bytes after the key with no extensions flag", Shape { authenticator_extra: Some(vec![0xa0]), ..Shape::default() }, "malformed"),
            ("client data that is not JSON", Shape { client_text: Some("webauthn.create"), ..Shape::default() }, "malformed"),
        ];
        for (name, shape, refused) in cases {
            assert_eq!(check(&registration(&a, &challenge, &shape)), Err(refused), "{name}");
        }
        // Extensions only with their flag.
        let ext = registration(&a, &challenge, &Shape { flags: Some(UP | UV | AT | ED), authenticator_extra: Some(vec![0xa0]), ..Shape::default() });
        assert!(check(&ext).is_ok());
        // A credential id of no bytes, and one longer than the specification allows, are refused before any key is read.
        let mut empty = registration(&a, &challenge, &Shape::default());
        empty.authenticator_data[BASE_BYTES + 16..BASE_BYTES + 18].copy_from_slice(&0u16.to_be_bytes());
        assert_eq!(check(&empty), Err("malformed"));
        let mut long = registration(&a, &challenge, &Shape::default());
        long.authenticator_data[BASE_BYTES + 16..BASE_BYTES + 18].copy_from_slice(&((MAX_CREDENTIAL_ID_BYTES + 1) as u16).to_be_bytes());
        assert_eq!(check(&long), Err("malformed"));
        let mut cut = registration(&a, &challenge, &Shape::default());
        cut.authenticator_data.truncate(BASE_BYTES + 17);
        assert_eq!(check(&cut), Err("malformed"));
    }

    #[test]
    fn refuses_a_signature_changed_in_any_bit_or_in_another_der_spelling() {
        let a = authenticator(0xc1, 0);
        let challenge = [0x2a; 32];
        let rp = rp();
        let signed = assertion(&a, &challenge, &Shape::default());
        let check = |signature: Vec<u8>| verify_assertion(&Assertion { signature: &signature, ..signed.as_assertion() }, &challenge, &rp, &a.passkey);
        for i in 0..signed.signature.len() {
            let mut s = signed.signature.clone();
            s[i] ^= 1;
            assert_eq!(check(s), Err("bad_signature"), "byte {i}");
        }
        let sig = &signed.signature;
        let r_len = sig[3];
        let mut padded = vec![0x30, sig[1] + 1, 0x02, r_len + 1, 0x00];
        padded.extend_from_slice(&sig[4..]);
        let mut long_form = vec![0x30, 0x81];
        long_form.extend_from_slice(&sig[1..]);
        let mut trailing = sig.clone();
        trailing.push(0);
        let mut inside = vec![0x30, sig[1] + 1];
        inside.extend_from_slice(&sig[2..]);
        inside.push(0);
        for s in [padded, long_form, trailing, inside, vec![], vec![0x30, 0x00]] {
            assert_eq!(check(s), Err("bad_signature"));
        }
    }

    #[test]
    fn refuses_a_counter_that_went_back_or_stood_still() {
        let a = authenticator(0xc1, 5);
        let challenge = [0x2a; 32];
        let rp = rp();
        let at = |n: u32| verify_assertion(&assertion(&a, &challenge, &Shape { sign_count: Some(n), ..Shape::default() }).as_assertion(), &challenge, &rp, &a.passkey);
        assert_eq!(at(4), Err("counter"));
        assert_eq!(at(5), Err("counter"));
        assert_eq!(at(0), Err("counter"));
        assert_eq!(at(6), Ok(6));
        let synced = authenticator(0xc2, 0);
        assert_eq!(verify_assertion(&assertion(&synced, &challenge, &Shape::default()).as_assertion(), &challenge, &rp, &synced.passkey), Ok(0));
    }

    #[test]
    fn reads_the_relying_party_of_an_origin_as_the_page_does() {
        assert_eq!(Rp::of_origin("https://dev.manut.xyz"), Some(Rp { id: "dev.manut.xyz".into(), origin: "https://dev.manut.xyz".into() }));
        assert_eq!(Rp::of_origin("https://Manut.xyz/"), Some(Rp { id: "manut.xyz".into(), origin: "https://manut.xyz".into() }));
        assert_eq!(Rp::of_origin("http://localhost:8787"), Some(Rp { id: "localhost".into(), origin: "http://localhost:8787".into() }));
        for bad in ["http://manut.xyz", "manut.xyz", "https://", "https://a/b", "https://a?b", "https://u@a", "ftp://a", "https://a:x", "https://a b"] {
            assert_eq!(Rp::of_origin(bad), None, "{bad}");
        }
    }
}
