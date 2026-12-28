//! Versioned binary envelope around DPAPI ciphertext.
//!
//! Layout (46-byte fixed header followed by ciphertext):
//! - bytes  0..8 : magic `b"MNWSECRT"`
//! - bytes  8..10: format version (`u16` little-endian, currently `1`)
//! - bytes 10..14: ciphertext length in bytes (`u32` little-endian)
//! - bytes 14..46: SHA-256 digest over `(magic || version || length || ciphertext)`
//! - bytes 46..  : DPAPI ciphertext blob
//!
//! Checking magic, version and declared length before checking the digest keeps
//! error classification exact (`UnsupportedVersion` vs `Corrupt`), while the
//! SHA-256 digest guarantees any flipped byte anywhere in the file is caught
//! before passing bytes into `CryptUnprotectData`. Real authenticity against an
//! attacker is enforced by DPAPI's own keyed MAC over the ciphertext and
//! account-bound entropy.

#[cfg(any(windows, test))]
use crate::StoreError;
#[cfg(any(windows, test))]
use crate::sha256::{Sha256, ct_eq_32};

/// Fixed 8-byte magic word identifying a `win-secrets` sealed file.
pub const MAGIC: &[u8; 8] = b"MNWSECRT";

/// Current on-disk envelope format version.
pub const FORMAT_VERSION: u16 = 1;

/// Fixed byte length of the envelope header (8 + 2 + 4 + 32 = 46 bytes).
pub const HEADER_LEN: usize = 8 + 2 + 4 + 32;

/// Maximum allowed plaintext value length in UTF-8 bytes (256 KiB).
pub const MAX_VALUE_BYTES: usize = 256 * 1024;

/// Maximum allowed on-disk sealed file length in bytes (1 MiB).
pub const MAX_FILE_BYTES: usize = 1024 * 1024;

/// Maximum allowed ciphertext length that fits inside `MAX_FILE_BYTES`.
#[cfg(any(windows, test))]
pub(crate) const MAX_CIPHERTEXT_BYTES: usize = MAX_FILE_BYTES - HEADER_LEN;

#[cfg(any(windows, test))]
fn envelope_digest(version_le: [u8; 2], len_le: [u8; 4], ciphertext: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(MAGIC);
    hasher.update(&version_le);
    hasher.update(&len_le);
    hasher.update(ciphertext);
    hasher.finalize()
}

/// Encodes `ciphertext` into a versioned envelope ready to write to disk.
#[cfg(any(windows, test))]
pub(crate) fn encode_envelope(ciphertext: &[u8]) -> Result<Vec<u8>, StoreError> {
    if ciphertext.is_empty() {
        return Err(StoreError::Corrupt);
    }
    if ciphertext.len() > MAX_CIPHERTEXT_BYTES {
        return Err(StoreError::FileTooLarge);
    }
    let version_le = FORMAT_VERSION.to_le_bytes();
    let len_u32 = u32::try_from(ciphertext.len()).map_err(|_| StoreError::FileTooLarge)?;
    let len_le = len_u32.to_le_bytes();
    let digest = envelope_digest(version_le, len_le, ciphertext);

    let mut out = Vec::with_capacity(HEADER_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&version_le);
    out.extend_from_slice(&len_le);
    out.extend_from_slice(&digest);
    out.extend_from_slice(ciphertext);
    Ok(out)
}

/// Validates an envelope read from disk and returns the borrowed ciphertext slice.
#[cfg(any(windows, test))]
pub(crate) fn decode_envelope(raw: &[u8]) -> Result<&[u8], StoreError> {
    if raw.len() > MAX_FILE_BYTES {
        return Err(StoreError::FileTooLarge);
    }
    if raw.len() < HEADER_LEN {
        return Err(StoreError::Corrupt);
    }
    if &raw[0..8] != MAGIC {
        return Err(StoreError::Corrupt);
    }
    let version_le = [raw[8], raw[9]];
    let version = u16::from_le_bytes(version_le);
    if version != FORMAT_VERSION {
        return Err(StoreError::UnsupportedVersion);
    }
    let len_le = [raw[10], raw[11], raw[12], raw[13]];
    let declared_len = u32::from_le_bytes(len_le) as usize;
    let ciphertext = &raw[HEADER_LEN..];
    if declared_len == 0 || declared_len != ciphertext.len() {
        return Err(StoreError::Corrupt);
    }
    let mut stored_digest = [0u8; 32];
    stored_digest.copy_from_slice(&raw[14..46]);
    let actual_digest = envelope_digest(version_le, len_le, ciphertext);
    if !ct_eq_32(&stored_digest, &actual_digest) {
        return Err(StoreError::Corrupt);
    }
    Ok(ciphertext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_valid_envelope_and_detects_every_single_byte_flip() {
        let payload = b"sample-sealed-bytes-for-unit-test";
        let encoded = encode_envelope(payload).unwrap();
        assert_eq!(decode_envelope(&encoded).unwrap(), payload);

        for i in 0..encoded.len() {
            let mut tampered = encoded.clone();
            tampered[i] ^= 0x01;
            let err = decode_envelope(&tampered).unwrap_err();
            if i == 8 || i == 9 {
                assert_eq!(err, StoreError::UnsupportedVersion, "byte {i}");
            } else {
                assert_eq!(err, StoreError::Corrupt, "byte {i}");
            }
        }
    }

    #[test]
    fn refuses_empty_truncated_oversized_and_wrong_length_envelopes() {
        assert_eq!(decode_envelope(&[]), Err(StoreError::Corrupt));
        assert_eq!(
            decode_envelope(&[0u8; HEADER_LEN - 1]),
            Err(StoreError::Corrupt)
        );

        let encoded = encode_envelope(b"hello").unwrap();
        assert_eq!(
            decode_envelope(&encoded[..encoded.len() - 1]),
            Err(StoreError::Corrupt)
        );

        let mut extended = encoded.clone();
        extended.push(0);
        assert_eq!(decode_envelope(&extended), Err(StoreError::Corrupt));

        let mut wrong_ver = encoded.clone();
        wrong_ver[8..10].copy_from_slice(&2u16.to_le_bytes());
        assert_eq!(
            decode_envelope(&wrong_ver),
            Err(StoreError::UnsupportedVersion)
        );

        let too_large = vec![0u8; MAX_FILE_BYTES + 1];
        assert_eq!(decode_envelope(&too_large), Err(StoreError::FileTooLarge));
    }
}
