//! RFC 2104 over the app's existing SHA-256, checked by all seven RFC 4231 SHA-256 vectors.
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use super::Error;

/// RFC 2104 section 2: https://www.rfc-editor.org/rfc/rfc2104.html#section-2.
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = Zeroizing::new([0u8; 64]);
    if key.len() > 64 {
        let mut digest: [u8; 32] = Sha256::digest(key).into();
        block[..32].copy_from_slice(&digest);
        digest.zeroize();
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner_pad = Zeroizing::new([0x36u8; 64]);
    let mut outer_pad = Zeroizing::new([0x5cu8; 64]);
    for i in 0..64 {
        inner_pad[i] ^= block[i];
        outer_pad[i] ^= block[i];
    }
    let mut inner = Sha256::new();
    inner.update(inner_pad.as_slice());
    inner.update(message);
    let mut inner_digest: [u8; 32] = inner.finalize().into();
    let mut outer = Sha256::new();
    outer.update(outer_pad.as_slice());
    outer.update(inner_digest);
    inner_digest.zeroize();
    outer.finalize().into()
}

/// Fixed work over every byte. The barriers prevent LLVM recognising an early-exit equality loop.
/// As with subtle's optimisation barriers, this is not a formal compiler-level timing guarantee.
pub(super) fn constant_time_eq(a: &[u8; 32], b: &[u8; 32]) -> bool {
    let mut different = 0u8;
    for i in 0..32 {
        different |= std::hint::black_box(a[i] ^ b[i]);
    }
    std::hint::black_box(different) == 0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Daemon,
    Client,
}

impl Side {
    fn label(self) -> &'static [u8] {
        match self {
            Self::Daemon => b"manut-term-daemon-v1:daemon\0",
            Self::Client => b"manut-term-daemon-v1:client\0",
        }
    }
}

/// Nonces must be fresh, independent 16-byte random values supplied by the caller for every connection.
/// Pid is the checked kernel/lock identity, not a peer's untrusted claim.
#[derive(Clone, Copy)]
pub struct Transcript {
    pub daemon_nonce: [u8; 16],
    pub client_nonce: [u8; 16],
    pub daemon_pid: u32,
}

/// No Debug or Clone: the secret belongs only to this handshake and is wiped when it ends.
pub struct MutualProof {
    key: Zeroizing<[u8; 32]>,
    transcript: Transcript,
    local: Side,
    sent: bool,
    verified: bool,
    failed: bool,
}

impl MutualProof {
    pub fn new(
        key: Zeroizing<[u8; 32]>,
        transcript: Transcript,
        local: Side,
    ) -> Result<Self, Error> {
        if transcript.daemon_pid == 0 || transcript.daemon_pid > i32::MAX as u32 {
            return Err(Error::Authentication);
        }
        Ok(Self {
            key,
            transcript,
            local,
            sent: false,
            verified: false,
            failed: false,
        })
    }

    fn mac(&self, side: Side) -> [u8; 32] {
        let mut transcript = Vec::with_capacity(64);
        transcript.extend_from_slice(side.label());
        transcript.extend_from_slice(&self.transcript.daemon_nonce);
        transcript.extend_from_slice(&self.transcript.client_nonce);
        transcript.extend_from_slice(&self.transcript.daemon_pid.to_be_bytes());
        hmac_sha256(&*self.key, &transcript)
    }

    pub fn answer(&mut self) -> Result<[u8; 32], Error> {
        if self.failed || self.sent {
            return Err(Error::Authentication);
        }
        self.sent = true;
        Ok(self.mac(self.local))
    }

    /// A bad, repeated or reflected proof poisons this handshake permanently.
    pub fn verify(&mut self, proof: &[u8; 32]) -> Result<(), Error> {
        if self.failed || self.verified {
            self.failed = true;
            return Err(Error::Authentication);
        }
        let peer = match self.local {
            Side::Daemon => Side::Client,
            Side::Client => Side::Daemon,
        };
        let expected = Zeroizing::new(self.mac(peer));
        if !constant_time_eq(&expected, proof) {
            self.failed = true;
            return Err(Error::Authentication);
        }
        self.verified = true;
        Ok(())
    }

    pub fn authenticated(&self) -> bool {
        self.sent && self.verified && !self.failed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(text: &str) -> Vec<u8> {
        (0..text.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn rfc4231_all_seven_sha256_vectors() {
        // The fifth vector specifies only its 128-bit prefix; the protocol always requires all 256 bits.
        // https://www.rfc-editor.org/rfc/rfc4231.html#section-4
        let cases = [
            (vec![0x0b; 20], b"Hi There".to_vec(), "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"),
            (b"Jefe".to_vec(), b"what do ya want for nothing?".to_vec(), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"),
            (vec![0xaa; 20], vec![0xdd; 50], "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe"),
            ((1..=25).collect(), vec![0xcd; 50], "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b"),
            (vec![0x0c; 20], b"Test With Truncation".to_vec(), "a3b6167473100ee06e0c796c2955552b"),
            (vec![0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First".to_vec(), "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"),
            (vec![0xaa; 131], b"This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm.".to_vec(), "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2"),
        ];
        for (key, data, expected) in cases {
            let expected = hex(expected);
            assert_eq!(&hmac_sha256(&key, &data)[..expected.len()], expected);
        }
    }

    fn transcript() -> Transcript {
        Transcript {
            daemon_nonce: [1; 16],
            client_nonce: [2; 16],
            daemon_pid: 1234,
        }
    }

    fn peer(side: Side, transcript: Transcript) -> MutualProof {
        MutualProof::new(Zeroizing::new([7; 32]), transcript, side).unwrap()
    }

    #[test]
    fn golden_transcript_matches_independent_python_hmac() {
        let fixture: serde_json::Value =
            serde_json::from_slice(include_bytes!("../../test-data/term-daemon/proof-v1.json"))
                .unwrap();
        for (side, name) in [(Side::Daemon, "daemon"), (Side::Client, "client")] {
            assert_eq!(
                peer(side, transcript()).answer().unwrap().as_slice(),
                hex(fixture[name].as_str().unwrap())
            );
        }
    }

    #[test]
    fn mutual_proof_needs_both_directions_and_refuses_reuse() {
        let mut daemon = peer(Side::Daemon, transcript());
        let mut client = peer(Side::Client, transcript());
        let daemon_mac = daemon.answer().unwrap();
        assert!(!daemon.authenticated());
        client.verify(&daemon_mac).unwrap();
        assert!(!client.authenticated());
        let client_mac = client.answer().unwrap();
        assert_ne!(daemon_mac, client_mac);
        daemon.verify(&client_mac).unwrap();
        assert!(daemon.authenticated() && client.authenticated());
        assert_eq!(daemon.verify(&client_mac), Err(Error::Authentication));
        assert!(!daemon.authenticated());
        assert_eq!(client.answer(), Err(Error::Authentication));
    }

    #[test]
    fn proof_rejects_wrong_key_replay_reflection_and_pid_change_both_ways() {
        for side in [Side::Daemon, Side::Client] {
            let opposite = if side == Side::Daemon {
                Side::Client
            } else {
                Side::Daemon
            };
            let good = peer(opposite, transcript()).answer().unwrap();
            let mut wrong_key =
                MutualProof::new(Zeroizing::new([8; 32]), transcript(), side).unwrap();
            assert_eq!(wrong_key.verify(&good), Err(Error::Authentication));
            for changed in [
                Transcript {
                    daemon_nonce: [3; 16],
                    ..transcript()
                },
                Transcript {
                    client_nonce: [4; 16],
                    ..transcript()
                },
                Transcript {
                    daemon_pid: 1235,
                    ..transcript()
                },
            ] {
                assert_eq!(
                    peer(side, changed).verify(&good),
                    Err(Error::Authentication)
                );
            }
            let reflected = peer(side, transcript()).answer().unwrap();
            let mut verifier = peer(side, transcript());
            assert_eq!(verifier.verify(&reflected), Err(Error::Authentication));
            assert_eq!(verifier.verify(&good), Err(Error::Authentication));
        }
    }

    #[test]
    fn compare_rejects_a_difference_at_every_position() {
        assert!(constant_time_eq(&[23; 32], &[23; 32]));
        for i in 0..32 {
            let mut other = [23; 32];
            other[i] ^= 128;
            assert!(!constant_time_eq(&[23; 32], &other));
        }
    }

    #[test]
    fn proof_uses_constant_time_compare_instead_of_ordinary_equality() {
        // Behaviour cannot distinguish constant work from early exit. Pin the call and barrier explicitly.
        let source = include_str!("proof.rs");
        let verify = source
            .split("pub fn verify(")
            .nth(1)
            .unwrap()
            .split("pub fn authenticated")
            .next()
            .unwrap();
        assert!(verify.contains("if !constant_time_eq(&expected, proof)"));
        let compare = source
            .split("fn constant_time_eq(")
            .nth(1)
            .unwrap()
            .split("#[derive")
            .next()
            .unwrap();
        assert!(compare.contains("for i in 0..32") && compare.contains("black_box(a[i] ^ b[i])"));
        assert!(!compare.contains("return"));
    }
}
