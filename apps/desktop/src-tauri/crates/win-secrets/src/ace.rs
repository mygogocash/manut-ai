//! Pure-Rust bounds checking and binary layout parsing for Windows `ACL` /
//! `ACCESS_ALLOWED_ACE` buffers.
//!
//! Keeping pointer offset validation and ACE/SID header decoding in safe Rust
//! avoids raw pointer dereferences of `GetAce` output pointers and lets every
//! bounds check run in unit tests on macOS, Linux, and Windows alike.

/// Byte length of a Win32 `ACL` header (`AclRevision`, `Sbz1`, `AclSize`,
/// `AceCount`, `Sbz2`).
pub(crate) const ACL_HEADER_LEN: usize = 8;

/// Byte length of a Win32 `ACE_HEADER` (`AceType`, `AceFlags`, `AceSize`).
pub(crate) const ACE_HEADER_LEN: usize = 4;

/// Minimum byte length of a Win32 `ACCESS_ALLOWED_ACE` (`Header` + `Mask` +
/// `SidStart`).
pub(crate) const MIN_ACCESS_ALLOWED_ACE_LEN: usize = 12;

/// Byte offset of `Mask` within `ACCESS_ALLOWED_ACE`.
pub(crate) const ACE_MASK_OFFSET: usize = 4;

/// Byte offset of `SidStart` within `ACCESS_ALLOWED_ACE`.
pub(crate) const ACE_SID_OFFSET: usize = 8;

/// Minimum byte length of a valid binary Windows `SID` header (revision,
/// sub-authority count, 6-byte identifier authority).
pub(crate) const MIN_SID_BYTES: usize = 8;

/// Maximum byte length of a valid binary Windows `SID`
/// (`SECURITY_MAX_SID_SIZE` = 8 + 15 * 4).
pub(crate) const MAX_SID_BYTES: usize = 68;

/// Windows binary `SID` revision number (`SID_REVISION`).
const SID_REVISION: u8 = 1;

/// Maximum number of 32-bit sub-authorities in a Windows `SID`
/// (`SID_MAX_SUB_AUTHORITIES`).
const SID_MAX_SUB_AUTHORITIES: usize = 15;

/// Validates that an ACE address returned by `GetAce` lies within the ACL body
/// (`[dacl_addr + ACL_HEADER_LEN, dacl_addr + acl_len)`) with room for at least
/// an `ACE_HEADER`, and returns its byte offset relative to `dacl_addr`.
pub(crate) fn checked_ace_offset(
    dacl_addr: usize,
    acl_len: usize,
    ace_addr: usize,
) -> Option<usize> {
    if acl_len < ACL_HEADER_LEN || acl_len > u16::MAX as usize {
        return None;
    }
    let offset = ace_addr.checked_sub(dacl_addr)?;
    if offset < ACL_HEADER_LEN {
        return None;
    }
    let end = offset.checked_add(ACE_HEADER_LEN)?;
    if end > acl_len {
        return None;
    }
    Some(offset)
}

/// Parses a strict `ACCESS_ALLOWED_ACE` from `remaining_acl` (the slice of the
/// ACL starting at the validated ACE offset) and returns the exact inline binary
/// `SID` slice when the ACE is non-inherited, grants all bits in `required_mask`,
/// and fits strictly within both `AceSize` and `remaining_acl`.
pub(crate) fn parse_strict_access_allowed_ace(
    remaining_acl: &[u8],
    allowed_type: u8,
    disallowed_flags: u32,
    required_mask: u32,
) -> Option<&[u8]> {
    if remaining_acl.len() < MIN_ACCESS_ALLOWED_ACE_LEN {
        return None;
    }
    let ace_type = remaining_acl[0];
    let ace_flags = remaining_acl[1];
    let ace_size = u16::from_le_bytes([remaining_acl[2], remaining_acl[3]]) as usize;

    if ace_type != allowed_type {
        return None;
    }
    if (ace_flags as u32 & disallowed_flags) != 0 {
        return None;
    }
    if ace_size < MIN_ACCESS_ALLOWED_ACE_LEN || ace_size > remaining_acl.len() {
        return None;
    }

    let mask = u32::from_le_bytes([
        remaining_acl[ACE_MASK_OFFSET],
        remaining_acl[ACE_MASK_OFFSET + 1],
        remaining_acl[ACE_MASK_OFFSET + 2],
        remaining_acl[ACE_MASK_OFFSET + 3],
    ]);
    if (mask & required_mask) != required_mask {
        return None;
    }

    let sid_area = &remaining_acl[ACE_SID_OFFSET..ace_size];
    if sid_area.len() < MIN_SID_BYTES {
        return None;
    }
    let revision = sid_area[0];
    let sub_authority_count = sid_area[1] as usize;
    if revision != SID_REVISION || sub_authority_count > SID_MAX_SUB_AUTHORITIES {
        return None;
    }
    let sid_len = MIN_SID_BYTES.checked_add(sub_authority_count.checked_mul(4)?)?;
    if sid_len > MAX_SID_BYTES || sid_len > sid_area.len() {
        return None;
    }

    Some(&sid_area[..sid_len])
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALLOWED: u8 = 0;
    const INHERIT_ONLY: u32 = 0x08;
    const INHERITED: u32 = 0x10;
    const DISALLOWED_FLAGS: u32 = INHERITED | INHERIT_ONLY;
    const ALL_ACCESS: u32 = 0x001F_01FF;

    fn build_sid(sub_auths: &[u32]) -> Vec<u8> {
        let mut sid = Vec::with_capacity(MIN_SID_BYTES + sub_auths.len() * 4);
        sid.push(SID_REVISION);
        sid.push(sub_auths.len() as u8);
        sid.extend_from_slice(&[0, 0, 0, 0, 0, 5]);
        for sub in sub_auths {
            sid.extend_from_slice(&sub.to_le_bytes());
        }
        sid
    }

    fn build_ace(ace_type: u8, ace_flags: u8, mask: u32, sid: &[u8], pad: usize) -> Vec<u8> {
        let total = ACE_SID_OFFSET + sid.len() + pad;
        let mut ace = Vec::with_capacity(total);
        ace.push(ace_type);
        ace.push(ace_flags);
        ace.extend_from_slice(&(total as u16).to_le_bytes());
        ace.extend_from_slice(&mask.to_le_bytes());
        ace.extend_from_slice(sid);
        ace.resize(total, 0);
        ace
    }

    fn parse(buf: &[u8]) -> Option<&[u8]> {
        parse_strict_access_allowed_ace(buf, ALLOWED, DISALLOWED_FLAGS, ALL_ACCESS)
    }

    #[test]
    fn checked_ace_offset_rejects_out_of_bounds_and_underflowing_addresses() {
        let base = 0x1000usize;
        let acl_len = 64usize;

        assert_eq!(
            checked_ace_offset(base, acl_len, base + ACL_HEADER_LEN),
            Some(ACL_HEADER_LEN)
        );
        assert_eq!(
            checked_ace_offset(base, acl_len, base + acl_len - ACE_HEADER_LEN),
            Some(acl_len - ACE_HEADER_LEN)
        );

        // Before the ACL base or inside the ACL header.
        assert_eq!(checked_ace_offset(base, acl_len, base - 4), None);
        assert_eq!(checked_ace_offset(base, acl_len, base), None);
        assert_eq!(
            checked_ace_offset(base, acl_len, base + ACL_HEADER_LEN - 1),
            None
        );

        // Past the ACL end or too close to the end to hold an ACE_HEADER.
        assert_eq!(
            checked_ace_offset(base, acl_len, base + acl_len - ACE_HEADER_LEN + 1),
            None
        );
        assert_eq!(checked_ace_offset(base, acl_len, base + acl_len), None);
        assert_eq!(checked_ace_offset(base, acl_len, usize::MAX), None);

        // Invalid ACL lengths (smaller than ACL header or exceeding Win32 u16 ACL size).
        assert_eq!(
            checked_ace_offset(base, ACL_HEADER_LEN - 1, base + ACL_HEADER_LEN),
            None
        );
        assert_eq!(
            checked_ace_offset(base, (u16::MAX as usize) + 1, base + ACL_HEADER_LEN),
            None
        );
    }

    #[test]
    fn parse_strict_ace_accepts_valid_system_and_user_aces_including_trailing_padding() {
        let system_sid = build_sid(&[18]);
        let ace = build_ace(ALLOWED, 0, ALL_ACCESS, &system_sid, 0);
        assert_eq!(parse(&ace), Some(system_sid.as_slice()));

        // Trailing alignment padding inside AceSize is tolerated while returning exact SID bytes.
        let user_sid = build_sid(&[21, 100, 200, 300, 1001]);
        let padded = build_ace(ALLOWED, 0x03, ALL_ACCESS, &user_sid, 4);
        assert_eq!(parse(&padded), Some(user_sid.as_slice()));
    }

    #[test]
    fn parse_strict_ace_rejects_truncated_oversized_and_non_strict_entries() {
        let system_sid = build_sid(&[18]);

        // Truncated buffer shorter than ACCESS_ALLOWED_ACE.
        assert_eq!(parse(&[0u8; MIN_ACCESS_ALLOWED_ACE_LEN - 1]), None);

        // AceSize claiming more bytes than remain in the ACL buffer.
        let mut oversized = build_ace(ALLOWED, 0, ALL_ACCESS, &system_sid, 0);
        let claimed = (oversized.len() + 4) as u16;
        oversized[2..4].copy_from_slice(&claimed.to_le_bytes());
        assert_eq!(parse(&oversized), None);

        // AceSize smaller than the inline SID length declared by SubAuthorityCount.
        let mut truncated = build_ace(ALLOWED, 0, ALL_ACCESS, &system_sid, 0);
        truncated[ACE_SID_OFFSET + 1] = 2;
        assert_eq!(parse(&truncated), None);

        // Invalid SID revision or sub-authority count > 15.
        let mut bad_rev = build_ace(ALLOWED, 0, ALL_ACCESS, &system_sid, 0);
        bad_rev[ACE_SID_OFFSET] = 2;
        assert_eq!(parse(&bad_rev), None);

        let max_sid = build_sid(&[0; 15]);
        let mut too_many = build_ace(ALLOWED, 0, ALL_ACCESS, &max_sid, 4);
        too_many[ACE_SID_OFFSET + 1] = 16;
        assert_eq!(parse(&too_many), None);

        // Wrong ACE type (e.g. ACCESS_DENIED_ACE_TYPE = 1).
        let denied = build_ace(1, 0, ALL_ACCESS, &system_sid, 0);
        assert_eq!(parse(&denied), None);

        // Inherited or inherit-only ACE flags.
        for bad_flag in [INHERITED as u8, INHERIT_ONLY as u8] {
            let flagged = build_ace(ALLOWED, bad_flag, ALL_ACCESS, &system_sid, 0);
            assert_eq!(parse(&flagged), None);
        }

        // Partial access mask missing FILE_ALL_ACCESS bits.
        let partial = build_ace(ALLOWED, 0, ALL_ACCESS & !1, &system_sid, 0);
        assert_eq!(parse(&partial), None);
    }
}
