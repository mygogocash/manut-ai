//! The desktop's own passkey for the machines it reaches (item 108e, docs/multi-machine.md, part 12).
//!
//! The browser page makes and uses a passkey through `navigator.credentials`. The desktop's page cannot: its address is
//! `tauri://localhost`, and WebAuthn refuses a relying party (the host the machine names, `dev.manut.xyz`) that is not
//! the page's own host or one of its parent domains, with a SecurityError, before any authenticator is asked. So the
//! shell is the authenticator. It makes a P-256 key for each machine (`machine_keys.rs` keeps it in the keychain item and
//! never gives its private half to the page), and signs only after macOS's own sheet (Touch ID, or the login password)
//! has been answered for that one use.
//!
//! What it makes and signs is laid out exactly as WebAuthn Level 3 lays out a platform authenticator's answer
//! (sections 6.1, 6.5.1 and 5.8.1): the same bytes `navigator.credentials` would return, with the user-present and
//! user-verified flags set because the sheet was answered. The machine therefore checks it with the code it already has
//! for any passkey (`packages/remote-channel/src/webauthn.ts`, `verifyPasskeyRegistration` and `verifyPasskeyAssertion`),
//! and no machine-side request, record or rule changes for the desktop. `test-data/machine-passkey.json` holds a
//! registration and an answer made by this code, which `apps/desktop/src/machines/passkeyFixture.test.ts` runs through
//! that very verifier.
//!
//! What the shell will not do: sign without the sheet being answered, sign for a relying party other than the one the
//! key was made for, sign anything but a 32-byte challenge, or make a key outside the pairing window the page opened
//! (`machine_keys.rs`). It keeps no signature counter: it always sends 0, as a synced passkey does, and the machine
//! does not compare a stored 0 with an answer of 0.

use sha2::{Digest, Sha256};

/// Flags of a creation: user present, user verified, attested credential data follows. Not backup eligible: a key that
/// lives in this Mac's keychain item is not a synced passkey.
pub const FLAGS_CREATE: u8 = 0x01 | 0x04 | 0x40;
/// Flags of an answer: user present and user verified.
pub const FLAGS_GET: u8 = 0x01 | 0x04;
/// The CTAP2 canonical ES256 COSE key's start: a map of five (kty 2, alg -7, crv 1), then x and y as 32-byte strings.
const COSE_PREFIX: [u8; 10] = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
const COSE_Y: [u8; 3] = [0x22, 0x58, 0x20];
/// The longest reason a sheet says; macOS puts it after "Manut AI is trying to".
pub const MAX_REASON_CHARS: usize = 80;

/// SHA-256 of the relying party's id, the first 32 bytes of the authenticator data.
pub fn rp_id_hash(rp_id: &str) -> [u8; 32] {
    Sha256::digest(rp_id.as_bytes()).into()
}

/// A credential id for a key: the SHA-256 of a label and the key's public point, so it is as unpredictable as the key
/// and the same key always has the same id. WebAuthn only asks for 16 to 1023 bytes that name the key.
pub fn credential_id(x: &[u8], y: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update(b"manut-machine-passkey v1");
    hash.update(x);
    hash.update(y);
    hash.finalize().into()
}

/// The authenticator data of a creation: the relying party's hash, the flags, a counter of 0, an all-zero AAGUID (this
/// is no certified authenticator, and no attestation is sent), the credential id and the public key as a COSE key.
pub fn registration_data(rp_id: &str, credential_id: &[u8], x: &[u8], y: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(37 + 16 + 2 + credential_id.len() + 77);
    data.extend_from_slice(&rp_id_hash(rp_id));
    data.push(FLAGS_CREATE);
    data.extend_from_slice(&0u32.to_be_bytes());
    data.extend_from_slice(&[0u8; 16]);
    data.extend_from_slice(&(credential_id.len() as u16).to_be_bytes());
    data.extend_from_slice(credential_id);
    data.extend_from_slice(&COSE_PREFIX);
    data.extend_from_slice(x);
    data.extend_from_slice(&COSE_Y);
    data.extend_from_slice(y);
    data
}

/// The authenticator data of an answer: 37 bytes, nothing attached.
pub fn assertion_data(rp_id: &str) -> [u8; 37] {
    let mut data = [0u8; 37];
    data[..32].copy_from_slice(&rp_id_hash(rp_id));
    data[32] = FLAGS_GET;
    data
}

/// What a ceremony's client data says it is for.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Ceremony {
    Create,
    Get,
}

#[derive(serde::Serialize)]
struct ClientData<'a> {
    r#type: &'a str,
    challenge: String,
    origin: &'a str,
    #[serde(rename = "crossOrigin")]
    cross_origin: bool,
}

/// The client data JSON (section 5.8.1): the ceremony, the challenge as base64url, the exact origin of the page that
/// asks, and that it is not in another site's frame. The shell builds it from the origin it kept at pairing, never from
/// what the page says, so a page cannot sign for another origin.
pub fn client_data(ceremony: Ceremony, challenge: &[u8], origin: &str) -> String {
    let data = ClientData {
        r#type: if ceremony == Ceremony::Create { "webauthn.create" } else { "webauthn.get" },
        challenge: crate::remote_keys::b64url(challenge),
        origin,
        cross_origin: false,
    };
    serde_json::to_string(&data).expect("a string and a bool always serialize")
}

/// What an answer's signature covers (section 7.2): the authenticator data, then the SHA-256 of the client data.
pub fn signed_bytes(authenticator_data: &[u8], client_data_json: &str) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(authenticator_data.len() + 32);
    bytes.extend_from_slice(authenticator_data);
    bytes.extend_from_slice(&Sha256::digest(client_data_json.as_bytes()));
    bytes
}

/// A relying party id the shell will make a key for: a host name, as `relyingParty` in `src/remote/host.ts` writes it
/// (letters, digits, dots and hyphens; a port is in the origin, not here).
pub fn rp_id_ok(rp_id: &str) -> bool {
    !rp_id.is_empty() && rp_id.len() <= 253 && rp_id.split('.').all(|l| !l.is_empty() && l.len() <= 63 && !l.starts_with('-') && !l.ends_with('-') && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

/// An origin as `relyingParty` writes it, `https://host` or `http://host:port`, whose host is the relying party's id: a
/// key made for one cannot be made to sign for another.
pub fn origin_ok(origin: &str, rp_id: &str) -> bool {
    let Some(rest) = origin.strip_prefix("https://").or_else(|| origin.strip_prefix("http://")) else { return false };
    let (host, port) = match rest.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    host == rp_id && port.is_none_or(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

/// The words a sheet shows: no control characters, spaces folded, at most `MAX_REASON_CHARS` characters. The page writes
/// them (they name the machine and the act, in the person's language), so they are only made safe to show here.
pub fn clean_reason(text: &str) -> String {
    let folded: String = text.chars().map(|c| if c.is_control() || c == '\u{2028}' || c == '\u{2029}' { ' ' } else { c }).collect();
    let words: Vec<&str> = folded.split_whitespace().collect();
    words.join(" ").chars().take(MAX_REASON_CHARS).collect::<String>().trim().to_string()
}

/// Why the person's own unlock was not given.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    /// The sheet was closed, cancelled or timed out: the person can press again.
    Cancelled,
    /// There is no way to ask here (not macOS, or a test): nothing was signed.
    Unavailable,
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Refusal::Cancelled => "cancelled",
            Refusal::Unavailable => "unavailable",
        }
    }
}

/// The person's own unlock for one use of a key: macOS's sheet in the app, a stand-in in a test.
pub trait Presence {
    /// Asks, and returns only once the person answered it. `reason` is already `clean_reason`.
    fn confirm(&self, reason: &str) -> Result<(), Refusal>;
}

/// macOS's own sheet: Touch ID, or the login password (`LAPolicyDeviceOwnerAuthentication`). No new crate: the existing
/// objc2 runtime calls the methods declared in the SDK's LAContext.h, as run_as_machine.rs does for ServiceManagement.
pub struct Os;

#[cfg(target_os = "macos")]
mod mac {
    use super::{Presence, Refusal};
    use block2::RcBlock;
    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject, Bool},
    };
    use objc2_foundation::{NSError, NSString};
    use std::sync::mpsc::channel;
    use std::time::Duration;

    #[link(name = "LocalAuthentication", kind = "framework")]
    extern "C" {}

    /// LAPolicyDeviceOwnerAuthentication (LAContext.h): Touch ID, or the user's password when Touch ID is not available.
    const POLICY_DEVICE_OWNER_AUTHENTICATION: isize = 2;
    /// How long the sheet may stay open before it counts as closed.
    const WAIT: Duration = Duration::from_secs(120);

    #[test]
    fn the_authentication_class_loads_without_opening_a_sheet() {
        assert!(AnyClass::get(c"LAContext").is_some());
    }

    impl Presence for super::Os {
        fn confirm(&self, reason: &str) -> Result<(), Refusal> {
            // A test must never open a sheet over the person's work.
            if cfg!(test) {
                return Err(Refusal::Unavailable);
            }
            let class = AnyClass::get(c"LAContext").ok_or(Refusal::Unavailable)?;
            // SAFETY: `new` on a class that exists returns a retained instance of it (LAContext.h).
            let context: Retained<AnyObject> = unsafe { msg_send![class, new] };
            let reason = NSString::from_str(reason);
            let (tx, rx) = channel();
            let reply = RcBlock::new(move |ok: Bool, _error: *mut NSError| {
                let _ = tx.send(ok.as_bool());
            });
            // SAFETY: the SDK declares evaluatePolicy:localizedReason:reply: with an NSInteger policy, an NSString that
            // must not be empty (`confirm`'s callers pass `clean_reason`, which is never empty here) and a block of a BOOL
            // and an NSError. The error is not read or logged: nothing the OS says reaches the page.
            let _: () = unsafe { msg_send![&context, evaluatePolicy: POLICY_DEVICE_OWNER_AUTHENTICATION, localizedReason: &*reason, reply: &*reply] };
            let answered = rx.recv_timeout(WAIT);
            // SAFETY: invalidate is the documented way to end a context's evaluation early (LAContext.h).
            let _: () = unsafe { msg_send![&context, invalidate] };
            match answered {
                Ok(true) => Ok(()),
                _ => Err(Refusal::Cancelled),
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl Presence for Os {
    fn confirm(&self, _reason: &str) -> Result<(), Refusal> {
        Err(Refusal::Unavailable)
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A stand-in for the person: answers each ask as told, and remembers the words it was shown.
    pub struct Person {
        pub answers: RefCell<Vec<Result<(), Refusal>>>,
        pub shown: RefCell<Vec<String>>,
    }

    impl Person {
        pub fn says(answers: Vec<Result<(), Refusal>>) -> Self {
            Person { answers: RefCell::new(answers), shown: RefCell::new(Vec::new()) }
        }
        pub fn yes() -> Self {
            Person::says(vec![Ok(()); 64])
        }
    }

    impl Presence for Person {
        fn confirm(&self, reason: &str) -> Result<(), Refusal> {
            self.shown.borrow_mut().push(reason.to_string());
            let mut answers = self.answers.borrow_mut();
            if answers.is_empty() { Err(Refusal::Cancelled) } else { answers.remove(0) }
        }
    }

    const X: [u8; 32] = [0x11; 32];
    const Y: [u8; 32] = [0x22; 32];

    #[test]
    fn lays_out_a_creation_as_webauthn_does() {
        let id = credential_id(&X, &Y);
        let data = registration_data("dev.manut.xyz", &id, &X, &Y);
        assert_eq!(data.len(), 37 + 16 + 2 + 32 + 77);
        assert_eq!(&data[..32], rp_id_hash("dev.manut.xyz"));
        assert_eq!(data[32], 0x45, "user present, user verified, attested data");
        assert_eq!(&data[33..37], &[0, 0, 0, 0], "a counter of zero");
        assert_eq!(&data[37..53], &[0u8; 16], "no AAGUID");
        assert_eq!(&data[53..55], &[0, 32]);
        assert_eq!(&data[55..87], &id);
        assert_eq!(&data[87..97], &COSE_PREFIX);
        assert_eq!(&data[97..129], &X);
        assert_eq!(&data[129..132], &COSE_Y);
        assert_eq!(&data[132..164], &Y);
        // No backup flags: a key in this Mac's keychain item is not a synced passkey.
        assert_eq!(data[32] & (0x08 | 0x10 | 0x80), 0);
    }

    #[test]
    fn lays_out_an_answer_as_webauthn_does() {
        let data = assertion_data("dev.manut.xyz");
        assert_eq!(data.len(), 37);
        assert_eq!(&data[..32], rp_id_hash("dev.manut.xyz"));
        assert_eq!(data[32], 0x05, "user present and user verified, nothing attached");
        assert_eq!(&data[33..], &[0, 0, 0, 0]);
        assert_ne!(rp_id_hash("dev.manut.xyz"), rp_id_hash("manut.xyz"));
    }

    #[test]
    fn names_a_key_by_its_point_only() {
        assert_eq!(credential_id(&X, &Y), credential_id(&X, &Y));
        assert_ne!(credential_id(&X, &Y), credential_id(&Y, &X));
        assert_ne!(credential_id(&X, &Y), credential_id(&X, &[0x23; 32]));
    }

    #[test]
    fn writes_the_client_data_the_machine_reads() {
        let challenge = [7u8; 32];
        let json = client_data(Ceremony::Get, &challenge, "https://dev.manut.xyz");
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["type"], "webauthn.get");
        assert_eq!(value["challenge"], crate::remote_keys::b64url(&challenge));
        assert_eq!(value["origin"], "https://dev.manut.xyz");
        assert_eq!(value["crossOrigin"], false);
        assert_eq!(value.as_object().unwrap().len(), 4, "no topOrigin, which the machine refuses");
        let create: serde_json::Value = serde_json::from_str(&client_data(Ceremony::Create, &challenge, "http://localhost:8787")).unwrap();
        assert_eq!(create["type"], "webauthn.create");
        assert_eq!(create["origin"], "http://localhost:8787");
        // An origin with a quote in it cannot break out of the JSON.
        let odd = client_data(Ceremony::Get, &challenge, "https://a\"b");
        assert_eq!(serde_json::from_str::<serde_json::Value>(&odd).unwrap()["origin"], "https://a\"b");
    }

    #[test]
    fn signs_over_the_data_then_the_hash_of_the_client_data() {
        let auth = assertion_data("dev.manut.xyz");
        let json = client_data(Ceremony::Get, &[1u8; 32], "https://dev.manut.xyz");
        let bytes = signed_bytes(&auth, &json);
        assert_eq!(bytes.len(), 37 + 32);
        assert_eq!(&bytes[..37], &auth);
        assert_eq!(&bytes[37..], Sha256::digest(json.as_bytes()).as_slice());
    }

    #[test]
    fn takes_only_a_host_name_and_an_origin_of_that_host() {
        for ok in ["dev.manut.xyz", "manut.xyz", "localhost", "127.0.0.1", "a-b.c1"] {
            assert!(rp_id_ok(ok), "{ok}");
        }
        for bad in ["", ".manut.xyz", "manut..xyz", "-a.b", "a-.b", "a b", "a/b", "a:8787", "ünï.test", &"a".repeat(64), &format!("{}.xyz", "a.".repeat(130))] {
            assert!(!rp_id_ok(bad), "{bad}");
        }
        assert!(origin_ok("https://dev.manut.xyz", "dev.manut.xyz"));
        assert!(origin_ok("http://localhost:8787", "localhost"));
        // Another host than the relying party's, and every way a port or a path can be wrong, are refused.
        assert!(!origin_ok("https://dev.manut.xyz", "other.manut.xyz"));
        for bad in ["http://dev.manut.xyz:", "https://dev.manut.xyz:12a", "https://dev.manut.xyz:123456", "ftp://dev.manut.xyz", "https://dev.manut.xyz/", "https://dev.manut.xyz/x", "https://user@dev.manut.xyz", "https://evil.test@dev.manut.xyz", ""] {
            assert!(!origin_ok(bad, "dev.manut.xyz"), "{bad}");
        }
    }

    #[test]
    fn shows_only_short_plain_words() {
        assert_eq!(clean_reason("answer an ask on Mac mini"), "answer an ask on Mac mini");
        assert_eq!(clean_reason("  allow \u{7}one\n action\u{2028}now  "), "allow one action now");
        assert_eq!(clean_reason(&"word ".repeat(40)).chars().count(), MAX_REASON_CHARS - 1, "cut, then the space at the cut is trimmed");
        assert_eq!(clean_reason("\u{7}\n "), "");
        assert_eq!(clean_reason("สมชาย の Mac"), "สมชาย の Mac");
    }

    #[test]
    fn the_stand_in_person_answers_as_told_and_the_real_sheet_never_opens_in_a_test() {
        let person = Person::says(vec![Ok(()), Err(Refusal::Cancelled)]);
        assert_eq!(person.confirm("one"), Ok(()));
        assert_eq!(person.confirm("two"), Err(Refusal::Cancelled));
        assert_eq!(person.confirm("three"), Err(Refusal::Cancelled), "nobody left to answer is a closed sheet");
        assert_eq!(*person.shown.borrow(), ["one", "two", "three"]);
        assert_eq!(Os.confirm("never shown"), Err(Refusal::Unavailable));
        assert_eq!(Refusal::Cancelled.code(), "cancelled");
        assert_eq!(Refusal::Unavailable.code(), "unavailable");
    }
}
