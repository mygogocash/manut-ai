//! Sensitive field detection and redaction for both accessibility trees and captured window pictures (item 408,
//! `docs/computer-use.md`).
//!
//! Adapted from Freefall (`walidboulanouar/freefall` at `b619728`, MIT: `app/Sources/FreefallClient/SecureFieldMask.swift`
//! and `clients/core/src/privacy.rs`).
//!
//! - Masks payment cards, bank accounts, national IDs and phone numbers in the tree's text, and keeps password field
//!   values unreadable.
//! - Paints solid opaque rectangles (never blur!) over every password field and every element holding sensitive values
//!   in the RGBA pixel buffer before encoding a PNG.
//! - Fails closed: if element frames cannot be read (or a sensitive or focused secure element has no valid frame), no
//!   picture is sent at all.

use std::sync::OnceLock;

use regex::Regex;

use super::capture::RgbaFrame;
use super::room::{Focus, Node};

/// Solid opaque mask color painted over sensitive rectangles (never blur).
pub const MASK_RGBA: [u8; 4] = [24, 24, 28, 255];

/// Outward padding (in Quartz points) around every masked rectangle so anti-aliased glyph edges never survive.
const MASK_PAD_PT: f64 = 2.0;

struct Patterns {
    iban: Regex,
    card_grouped: Regex,
    card_digits: Regex,
    thai_id_grouped: Regex,
    us_ssn: Regex,
    thai_bank: Regex,
    labeled_card: Regex,
    labeled_bank: Regex,
    labeled_id: Regex,
    labeled_phone: Regex,
    intl_phone: Regex,
    local_phone: Regex,
    bare_13_digits: Regex,
}

fn patterns() -> &'static Patterns {
    static PATS: OnceLock<Patterns> = OnceLock::new();
    PATS.get_or_init(|| Patterns {
        // Standard IBAN: 2 letters + 2 check digits + 11..30 alphanumerics (with optional spaces/hyphens).
        // Boundary checks run on ASCII chars so non-ASCII scripts like Thai adjacent to an IBAN still match.
        iban: Regex::new(r"[A-Z]{2}[0-9]{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?").unwrap(),
        // 4 groups of 4 digits (e.g. 4532-1234-5678-9010 or 4532 1234 5678 9010).
        card_grouped: Regex::new(r"[0-9]{4}[ -][0-9]{4}[ -][0-9]{4}[ -][0-9]{4}").unwrap(),
        // Candidate 13..19 digit sequence (optionally separated by spaces/hyphens), checked via Luhn.
        card_digits: Regex::new(r"[0-9](?:[ -]?[0-9]){12,18}").unwrap(),
        // Thai 13-digit national ID grouped: 1-1007-01234-56-1 (spaces or hyphens).
        thai_id_grouped: Regex::new(r"[0-9][ -][0-9]{4}[ -][0-9]{5}[ -][0-9]{2}[ -][0-9]").unwrap(),
        // US SSN: 123-45-6789.
        us_ssn: Regex::new(r"[0-9]{3}-[0-9]{2}-[0-9]{4}").unwrap(),
        // Thai bank account formats: 123-4-56789-0 or 123-456789-0.
        thai_bank: Regex::new(r"[0-9]{3}-[0-9]-[0-9]{5}-[0-9]|[0-9]{3}-[0-9]{6}-[0-9]").unwrap(),
        // Explicitly labeled card/PAN numbers (even synthetic test numbers).
        labeled_card: Regex::new(r"(?i)(card(?:\s*(?:no|num|number|#))?|pan|บัตรเครดิต|บัตรเดบิต|เลขบัตร)\s*[:#]?\s*[0-9][0-9 -]{10,22}[0-9]").unwrap(),
        // Explicitly labeled bank / account / routing numbers.
        labeled_bank: Regex::new(r"(?i)((?:bank\s*)?(?:account|acct)(?:\s*(?:no|num|number|#))?|routing(?:\s*(?:no|number))?|เลขที่บัญชี|เลขบัญชี|บัญชีธนาคาร)\s*[:#]?\s*[A-Z0-9][A-Z0-9 -]{5,24}[0-9]").unwrap(),
        // Explicitly labeled national ID / citizen ID / SSN / tax ID / passport ID numbers (including "Citizen <9+ digits>").
        labeled_id: Regex::new(r"(?i)((?:national|citizen|thai|tax|personal|resident)\s*id|id\s*(?:no|num|number|card)|ssn|nric|my\s*number|บัตรประชาชน|เลขประจำตัว(?:ประชาชน)?)\s*[:#]?\s*[A-Z0-9][A-Z0-9 -]{5,20}[0-9]|(?i)(citizen)\s*[:#]?\s*[0-9][0-9 -]{7,18}[0-9]").unwrap(),
        // Explicitly labeled phone numbers.
        labeled_phone: Regex::new(r"(?i)(phone|mobile|tel|telephone|whatsapp|call|เบอร์โทร(?:ศัพท์)?|โทร)\s*[:#]?\s*\+?[0-9][0-9(). -]{6,18}[0-9]").unwrap(),
        // International phone with + country code (e.g. +66 81-234-5678, +1 (415) 555-0192, +81 90-1234-5678).
        intl_phone: Regex::new(r"\+[0-9]{1,3}[ .-]?(?:\([0-9]{1,4}\)[ .-]?)?(?:[0-9][ .-]?){7,12}[0-9]").unwrap(),
        // Local formatted phone numbers: (415) 555-0192, 415-555-0192, 081-234-5678, 081 234 5678, 0812345678,
        // 02-123-4567, 090-1234-5678, 010-1234-5678, 138-0013-8000.
        local_phone: Regex::new(r"\([0-9]{2,4}\)[ .-]?[0-9]{3,4}[ .-][0-9]{4}|0[689][0-9][ .-]?[0-9]{3}[ .-]?[0-9]{4}|0[2-57][ .-][0-9]{3}[ .-][0-9]{4}|0[789]0[ .-][0-9]{4}[ .-][0-9]{4}|010[ .-][0-9]{4}[ .-][0-9]{4}|1[3-9][0-9][ .-][0-9]{4}[ .-][0-9]{4}|[2-9][0-9]{2}[ .-][0-9]{3}[ .-][0-9]{4}").unwrap(),
        // Unseparated 13-digit candidate checked with Thai national ID mod-11 checksum.
        bare_13_digits: Regex::new(r"[0-9]{13}").unwrap(),
    })
}

fn is_any_digit(c: char) -> bool {
    c.is_ascii_digit() || ('\u{0E50}'..='\u{0E59}').contains(&c) || ('\u{FF10}'..='\u{FF19}').contains(&c)
}

/// Maps Thai (`๐-๙`) and fullwidth (`０-９`) numerals to ASCII digits while recording each normalized byte boundary's
/// offset in `text`, so non-sensitive Thai numerals stay untouched while sensitive patterns match uniformly.
fn normalize_digits_with_map(text: &str) -> (String, Vec<usize>) {
    let mut norm = String::with_capacity(text.len());
    let mut map = Vec::with_capacity(text.len() + 1);
    for (orig_idx, ch) in text.char_indices() {
        let mapped = match ch {
            '\u{0E50}'..='\u{0E59}' => (b'0' + (ch as u32 - 0x0E50) as u8) as char,
            '\u{FF10}'..='\u{FF19}' => (b'0' + (ch as u32 - 0xFF10) as u8) as char,
            other => other,
        };
        let mut buf = [0u8; 4];
        let s = mapped.encode_utf8(&mut buf);
        for _ in 0..s.len() {
            map.push(orig_idx);
        }
        norm.push_str(s);
    }
    map.push(text.len());
    (norm, map)
}

#[derive(Copy, Clone)]
enum Boundary {
    None,
    /// Neither adjacent character in the normalized string may be an ASCII digit (`0-9`).
    NonDigit,
    /// Neither adjacent character may be ASCII alphanumeric (`A-Z`, `a-z`, `0-9`); non-ASCII scripts like Thai still match.
    NonAsciiAlnum,
}

fn boundary_ok(norm: &str, start: usize, end: usize, kind: Boundary) -> bool {
    let prev = norm[..start].chars().next_back();
    let next = norm[end..].chars().next();
    match kind {
        Boundary::None => true,
        Boundary::NonDigit => {
            !prev.is_some_and(|c| c.is_ascii_digit()) && !next.is_some_and(|c| c.is_ascii_digit())
        }
        Boundary::NonAsciiAlnum => {
            !prev.is_some_and(|c| c.is_ascii_alphanumeric()) && !next.is_some_and(|c| c.is_ascii_alphanumeric())
        }
    }
}

/// Runs `re` over digit-normalized `text` with ASCII-safe boundary enforcement and splices accepted replacements back
/// into the original byte spans of `text`.
fn replace_with_norm<F>(text: &str, re: &Regex, boundary: Boundary, mut repl: F) -> (String, bool)
where
    F: FnMut(&str, &[usize], &regex::Captures<'_>) -> Option<String>,
{
    let (norm, map) = normalize_digits_with_map(text);
    let mut out = String::with_capacity(text.len());
    let mut last_orig = 0usize;
    let mut hit = false;
    for caps in re.captures_iter(&norm) {
        let m = caps.get(0).unwrap();
        if !boundary_ok(&norm, m.start(), m.end(), boundary) {
            continue;
        }
        if let Some(replacement) = repl(text, &map, &caps) {
            let orig_start = map[m.start()];
            let orig_end = map[m.end()];
            out.push_str(&text[last_orig..orig_start]);
            out.push_str(&replacement);
            last_orig = orig_end;
            hit = true;
        }
    }
    if !hit {
        return (text.to_string(), false);
    }
    out.push_str(&text[last_orig..]);
    (out, true)
}

/// Standard Luhn check for 13..=19 digit payment card numbers.
pub fn luhn_valid(digits: &str) -> bool {
    if !(13..=19).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let mut sum = 0u32;
    let mut double = false;
    for b in digits.bytes().rev() {
        let mut d = (b - b'0') as u32;
        if double {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
        double = !double;
    }
    sum % 10 == 0
}

/// Thai 13-digit national ID mod-11 check digit.
pub fn thai_id_valid(digits: &str) -> bool {
    if digits.len() != 13 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let b = digits.as_bytes();
    if b[0] == b'0' {
        return false;
    }
    let mut sum = 0u32;
    for (i, &ch) in b[..12].iter().enumerate() {
        sum += ((ch - b'0') as u32) * (13 - i as u32);
    }
    let check = (11 - (sum % 11)) % 10;
    check == (b[12] - b'0') as u32
}

/// Masks payment card numbers, bank accounts, national IDs, and phone numbers in `text`, returning the masked string
/// and whether anything sensitive was found. Zero sensitive digits (ASCII, Thai `๐-๙`, or fullwidth `０-９`) survive.
pub fn mask_text(text: &str) -> (String, bool) {
    if text.is_empty() || !text.chars().any(is_any_digit) {
        return (text.to_string(), false);
    }
    let p = patterns();
    let mut out = text.to_string();
    let mut hit = false;

    // 1. Labeled forms first so labels stay readable while the digits disappear completely.
    for (re, tag) in [
        (&p.labeled_card, "[hidden: card]"),
        (&p.labeled_bank, "[hidden: bank account]"),
        (&p.labeled_id, "[hidden: national id]"),
        (&p.labeled_phone, "[hidden: phone]"),
    ] {
        let (next, changed) = replace_with_norm(&out, re, Boundary::None, |orig, map, caps| {
            let label = caps
                .get(1)
                .or_else(|| caps.get(2))
                .map_or("", |m| &orig[map[m.start()]..map[m.end()]]);
            Some(format!("{label}: {tag}"))
        });
        if changed {
            out = next;
            hit = true;
        }
    }

    // 2. IBAN (strictly verified to contain at least 8 digits so ordinary words never match).
    let (next, changed) = replace_with_norm(&out, &p.iban, Boundary::NonAsciiAlnum, |_orig, _map, caps| {
        let m = caps.get(0).unwrap().as_str();
        let compact: String = m.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        let digits = compact.bytes().filter(u8::is_ascii_digit).count();
        (compact.len() >= 15 && compact.len() <= 34 && digits >= 8).then(|| "[hidden: bank account]".to_string())
    });
    if changed {
        out = next;
        hit = true;
    }

    // 3. Grouped 16-digit card numbers (XXXX-XXXX-XXXX-XXXX / XXXX XXXX XXXX XXXX).
    let (next, changed) = replace_with_norm(&out, &p.card_grouped, Boundary::NonDigit, |_, _, _| Some("[hidden: card]".to_string()));
    if changed {
        out = next;
        hit = true;
    }

    // 4. Luhn-valid 13..=19 digit card numbers (bare or spaced/hyphenated).
    let (next, changed) = replace_with_norm(&out, &p.card_digits, Boundary::NonDigit, |_, _, caps| {
        let digits: String = caps.get(0).unwrap().as_str().chars().filter(char::is_ascii_digit).collect();
        luhn_valid(&digits).then(|| "[hidden: card]".to_string())
    });
    if changed {
        out = next;
        hit = true;
    }

    // 5. Thai grouped 13-digit national IDs, bare checksum-valid 13-digit Thai IDs, and US SSNs.
    let (next, changed) = replace_with_norm(&out, &p.thai_id_grouped, Boundary::NonDigit, |_, _, _| Some("[hidden: national id]".to_string()));
    if changed {
        out = next;
        hit = true;
    }
    let (next, changed) = replace_with_norm(&out, &p.bare_13_digits, Boundary::NonDigit, |_, _, caps| {
        thai_id_valid(caps.get(0).unwrap().as_str()).then(|| "[hidden: national id]".to_string())
    });
    if changed {
        out = next;
        hit = true;
    }
    let (next, changed) = replace_with_norm(&out, &p.us_ssn, Boundary::NonDigit, |_, _, _| Some("[hidden: national id]".to_string()));
    if changed {
        out = next;
        hit = true;
    }

    // 6. Thai bank account formats (XXX-X-XXXXX-X / XXX-XXXXXX-X).
    let (next, changed) = replace_with_norm(&out, &p.thai_bank, Boundary::NonDigit, |_, _, _| Some("[hidden: bank account]".to_string()));
    if changed {
        out = next;
        hit = true;
    }

    // 7. International and local phone numbers.
    let (next, changed) = replace_with_norm(&out, &p.intl_phone, Boundary::NonDigit, |_, _, _| Some("[hidden: phone]".to_string()));
    if changed {
        out = next;
        hit = true;
    }
    let (next, changed) = replace_with_norm(&out, &p.local_phone, Boundary::NonDigit, |_, _, _| Some("[hidden: phone]".to_string()));
    if changed {
        out = next;
        hit = true;
    }

    (out, hit)
}

/// Whether a control's own label names a sensitive input field (e.g. a card number, bank account, national ID, phone
/// or CVV field) whose pixels should be painted over even if the field holds digits that do not match a standalone
/// checksum (for example a partial card number or CVV being typed).
fn sensitive_field_label(label: &str) -> bool {
    let lower = label.to_ascii_lowercase();
    for kw in [
        "password",
        "passcode",
        "pin code",
        "cvv",
        "cvc",
        "card number",
        "credit card",
        "debit card",
        "bank account",
        "account number",
        "routing number",
        "iban",
        "national id",
        "citizen id",
        "ssn",
        "social security",
        "phone number",
        "mobile number",
        "รหัสผ่าน",
        "เลขบัตร",
        "เลขบัญชี",
        "เลขที่บัญชี",
        "บัตรประชาชน",
        "เลขประจำตัว",
        "เบอร์โทร",
    ] {
        if lower.contains(kw) {
            return true;
        }
    }
    false
}

fn is_text_input_role(role: &str) -> bool {
    matches!(role, "AXTextField" | "AXTextArea" | "AXComboBox" | "AXSearchField" | "AXSecureTextField")
}

fn is_static_or_cell_role(role: &str) -> bool {
    matches!(role, "AXStaticText" | "AXCell")
}

/// True when a static/cell node acts purely as a sensitive field caption (e.g. `"Bank Account"` in one cell whose
/// value sits in the immediately following sibling cell or text node).
fn is_sensitive_caption_node(role: &str, raw_label: &str, raw_val: Option<&str>) -> bool {
    if !is_static_or_cell_role(role) {
        return false;
    }
    let val_empty = raw_val.map_or(true, |v| v.trim().is_empty());
    let caption = if !raw_label.trim().is_empty() && val_empty {
        raw_label.trim()
    } else if raw_label.trim().is_empty() {
        raw_val.map(str::trim).unwrap_or("")
    } else {
        return false;
    };
    !caption.is_empty() && caption.chars().count() <= 40 && !caption.chars().any(is_any_digit) && sensitive_field_label(caption)
}

/// Masks sensitive values in every node of `nodes` in place (stripping password values and masking cards, bank
/// accounts, national IDs, and phone numbers in both `label` and `value`). Returns the indices of every node that is a
/// password field or held sensitive data, so its frame is painted over in any captured picture.
pub fn mask_nodes(nodes: &mut [Node]) -> Vec<usize> {
    let mut sensitive = Vec::new();
    let mut prev_sensitive_caption: Option<usize> = None;
    for (i, n) in nodes.iter_mut().enumerate() {
        let mut is_sens = n.secure() || n.label.contains("[hidden");
        if n.secure() {
            n.value = None;
        }
        let raw_label = n.label.clone();
        let raw_val_ref = n.value.as_deref();
        let caption_here = is_sensitive_caption_node(&n.role, &raw_label, raw_val_ref);
        let value_role = is_text_input_role(&n.role) || is_static_or_cell_role(&n.role);
        let inherited_from_caption = prev_sensitive_caption.is_some_and(|d| n.depth == d) && value_role && !caption_here;
        let field_labeled_sensitive = (value_role && sensitive_field_label(&raw_label)) || inherited_from_caption;
        if field_labeled_sensitive {
            is_sens = true;
        }
        if inherited_from_caption {
            if !n.label.trim().is_empty() {
                n.label = "[hidden]".to_string();
            }
            if let Some(val) = n.value.as_deref() {
                if !val.trim().is_empty() {
                    n.value = Some("[hidden]".to_string());
                }
            }
        } else {
            let (masked_label, hit_l) = mask_text(&raw_label);
            if hit_l {
                n.label = masked_label;
                is_sens = true;
            }
            if let Some(val) = n.value.take() {
                if val.contains("[hidden") {
                    is_sens = true;
                }
                if field_labeled_sensitive && !val.trim().is_empty() {
                    // Once a field's label marks it sensitive (e.g. "Password"), hide its value regardless of characters.
                    n.value = Some("[hidden]".to_string());
                    is_sens = true;
                } else {
                    let (masked_val, hit_v) = mask_text(&val);
                    if hit_v {
                        is_sens = true;
                        n.value = Some(masked_val);
                    } else if !raw_label.trim().is_empty() && !val.trim().is_empty() {
                        // Check labeled-number patterns across `label` + `value` combined (e.g. label "Account",
                        // value "9876543210"), while preserving ordinary non-sensitive fields like "Order" + "1042".
                        let combined = format!("{raw_label}: {val}");
                        let (masked_combined, hit_c) = mask_text(&combined);
                        if hit_c {
                            let prefix = format!("{raw_label}: ");
                            let replacement = masked_combined
                                .strip_prefix(&prefix)
                                .map(str::to_string)
                                .unwrap_or_else(|| "[hidden]".to_string());
                            n.value = Some(replacement);
                            is_sens = true;
                        } else {
                            n.value = Some(masked_val);
                        }
                    } else {
                        n.value = Some(masked_val);
                    }
                }
            }
        }
        prev_sensitive_caption = caption_here.then_some(n.depth);
        if is_sens {
            sensitive.push(i);
        }
    }
    sensitive
}

fn valid_frame_rect(r: [i64; 4]) -> bool {
    r[2] > 0 && r[3] > 0
}

/// Paints solid opaque rectangles ([`MASK_RGBA`], never blur) over every sensitive element and any focused password
/// field in `frame`, rounding outward so no pixel edge survives (adapted from Freefall's `privacy.rs::black_out` and
/// `SecureFieldMask.swift`).
///
/// **Fails closed:** if the tree is empty or incomplete (truncated at the node/depth limit), if `frames` cannot be
/// read (`frames.len() != nodes.len()`), or if any sensitive node, any focused password field, or any text/content
/// element lacks a readable positive frame, returns `Err` so the caller sends NO picture.
pub fn paint_sensitive_regions(
    frame: &mut RgbaFrame,
    nodes: &[Node],
    frames: &[Option<[i64; 4]>],
    focused: Option<&Focus>,
    sensitive_indices: &[usize],
    tree_complete: bool,
) -> Result<usize, String> {
    if !frame.valid() {
        return Err("the picture had an invalid frame".into());
    }
    if nodes.is_empty() {
        return Err("no accessibility controls were read for this window, so sensitive fields cannot be verified and no picture was sent".into());
    }
    if !tree_complete {
        return Err("the window tree was cut at its node or depth limit, so sensitive fields beyond the limit cannot be verified and no picture was sent".into());
    }
    if frames.len() != nodes.len() {
        return Err("element frames could not be read, so sensitive fields cannot be hidden".into());
    }
    // Fail closed if the root window's live AX frame does not align with `frame.region` (window drag or display
    // reconfiguration mid-capture would paint masks at the wrong coordinates).
    let Some(root_frame) = frames.first().copied().flatten().filter(|r| valid_frame_rect(*r)) else {
        return Err("the window frame could not be read, so sensitive fields cannot be aligned and no picture was sent".into());
    };
    if (0..4).any(|k| (root_frame[k] as f64 - frame.region[k]).abs() >= 1.0) {
        return Err("the window moved while capturing the picture, so sensitive fields could not be aligned and no picture was sent".into());
    }

    // Fail closed if any element that could display text or holds sensitive data has an unreadable frame.
    let mut rects: Vec<[f64; 4]> = Vec::new();
    let mut readable_count = 0usize;
    for (i, n) in nodes.iter().enumerate() {
        let f = frames.get(i).copied().flatten().filter(|r| valid_frame_rect(*r));
        if f.is_some() {
            readable_count += 1;
        }
        let is_sens = sensitive_indices.contains(&i) || n.secure();
        if is_sens {
            let Some([x, y, w, h]) = f else {
                return Err("a sensitive field's frame could not be read, so no picture was sent".into());
            };
            rects.push([x as f64 - MASK_PAD_PT, y as f64 - MASK_PAD_PT, w as f64 + 2.0 * MASK_PAD_PT, h as f64 + 2.0 * MASK_PAD_PT]);
        } else if f.is_none() && (is_text_input_role(&n.role) || n.role == "AXStaticText" || n.role == "AXWebArea") {
            return Err("element frames could not be read, so sensitive fields cannot be hidden".into());
        }
    }
    if !nodes.is_empty() && readable_count == 0 {
        return Err("element frames could not be read, so sensitive fields cannot be hidden".into());
    }

    // Fail closed on a focused password field (Freefall `SecureFieldMask.swift`).
    if let Some(foc) = focused {
        if let Some((ctrl, place)) = &foc.control {
            if ctrl.secure() {
                let Some([x, y, w, h]) = place.frame.filter(|r| valid_frame_rect(*r)) else {
                    return Err("the focused password field's frame could not be read, so no picture was sent".into());
                };
                rects.push([x as f64 - MASK_PAD_PT, y as f64 - MASK_PAD_PT, w as f64 + 2.0 * MASK_PAD_PT, h as f64 + 2.0 * MASK_PAD_PT]);
            }
        }
    }

    paint_rects(frame, &rects);
    Ok(rects.len())
}

/// Paints solid opaque rectangles (`MASK_RGBA`) over every global-point rect in `hide` inside `frame`, rounding outward
/// via `floor`/`ceil` so no pixel edge survives (Freefall `privacy.rs::black_out`).
pub fn paint_rects(frame: &mut RgbaFrame, hide: &[[f64; 4]]) {
    if !frame.valid() {
        return;
    }
    let reg = frame.region;
    let sx = frame.width as f64 / reg[2];
    let sy = frame.height as f64 / reg[3];
    let w_px = frame.width as usize;
    let h_px = frame.height as usize;

    for r in hide {
        let x_lo = r[0].max(reg[0]);
        let y_lo = r[1].max(reg[1]);
        let x_hi = (r[0] + r[2]).min(reg[0] + reg[2]);
        let y_hi = (r[1] + r[3]).min(reg[1] + reg[3]);
        if x_hi <= x_lo || y_hi <= y_lo {
            continue;
        }
        let x0 = (((x_lo - reg[0]) * sx).floor().max(0.0) as usize).min(w_px);
        let y0 = (((y_lo - reg[1]) * sy).floor().max(0.0) as usize).min(h_px);
        let x1 = (((x_hi - reg[0]) * sx).ceil().max(0.0) as usize).min(w_px);
        let y1 = (((y_hi - reg[1]) * sy).ceil().max(0.0) as usize).min(h_px);
        for row in y0..y1 {
            for col in x0..x1 {
                let idx = (row * w_px + col) * 4;
                frame.pixels[idx..idx + 4].copy_from_slice(&MASK_RGBA);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_cards_bank_accounts_national_ids_and_phones_without_leaving_digits() {
        let cases = [
            ("Card 4532-1234-5678-9010", "4532"),
            ("Pay with 4532 1234 5678 9010 now", "9010"),
            ("Amex 378282246310005", "3782"),
            ("IBAN DE89 3704 0044 0532 0130 00", "3704"),
            ("Bank account 123-4-56789-0", "56789"),
            ("Account: 9876543210", "987654"),
            ("เลขบัญชี 012-3-45678-9", "45678"),
            ("Thai ID 1-1007-01234-56-1", "01234"),
            ("Citizen 1100701234569", "11007"),
            ("Ref 1100701234561", "11007"),
            ("SSN 123-45-6789", "6789"),
            ("Call +66 81-234-5678", "234"),
            ("Tel 081-234-5678", "5678"),
            ("Phone (415) 555-0192", "0192"),
            ("Mobile 090-1234-5678", "1234"),
        ];
        for (input, forbidden) in cases {
            let (masked, hit) = mask_text(input);
            assert!(hit, "expected sensitive match for: {input}");
            assert!(!masked.contains(forbidden), "digit fragment {forbidden} leaked in {masked:?} from {input:?}");
            assert!(masked.contains("[hidden:"), "expected hidden marker in {masked:?}");
        }
    }

    #[test]
    fn ordinary_non_sensitive_numbers_stay_readable() {
        assert!(thai_id_valid("1100701234561"));
        assert!(!thai_id_valid("1100701234569"));
        for safe in ["Order #1042", "Total: $19.99", "Year 2026", "42 items in stock", "27/12/2026", "Window 1 of 2", "Citizen 2026", "Ref 1700000000000"] {
            let (masked, hit) = mask_text(safe);
            assert!(!hit, "false positive on {safe:?} -> {masked:?}");
            assert_eq!(masked, safe);
        }
    }

    #[test]
    fn paint_sensitive_regions_fails_closed_when_frames_cannot_be_read() {
        use std::sync::Arc;
        let mut frame = RgbaFrame::new_solid(200, 120, [0.0, 0.0, 200.0, 120.0], [255, 255, 255, 255]);
        let root = Node {
            depth: 0,
            role: "AXWindow".into(),
            subrole: String::new(),
            label: "Form".into(),
            value: None,
            enabled: true,
            address: None,
            handle: Arc::new(0usize),
        };
        let node = Node {
            depth: 1,
            role: "AXTextField".into(),
            subrole: String::new(),
            label: "Card".into(),
            value: Some("[hidden: card]".into()),
            enabled: true,
            address: None,
            handle: Arc::new(1usize),
        };
        let tree = [root, node];
        // Missing frame on a sensitive node must fail closed.
        assert!(paint_sensitive_regions(&mut frame, &tree, &[Some([0, 0, 200, 120]), None], None, &[1], true).is_err());
        // Zero-width frame must fail closed.
        assert!(paint_sensitive_regions(&mut frame, &tree, &[Some([0, 0, 200, 120]), Some([10, 10, 0, 20])], None, &[1], true).is_err());
        // Shifted root window frame (window moved or display reconfigured) must fail closed.
        assert!(paint_sensitive_regions(&mut frame, &tree, &[Some([20, 0, 200, 120]), Some([20, 30, 80, 24])], None, &[1], true).is_err());
        // Mismatched frames list must fail closed.
        assert!(paint_sensitive_regions(&mut frame, &tree, &[], None, &[1], true).is_err());
        // Empty tree and truncated tree must both fail closed.
        assert!(paint_sensitive_regions(&mut frame, &[], &[], None, &[], true).is_err());
        assert!(paint_sensitive_regions(&mut frame, &tree, &[Some([0, 0, 200, 120]), Some([10, 10, 80, 20])], None, &[1], false).is_err());
        // Complete tree with aligned root + readable sensitive frame paints solid MASK_RGBA.
        let count = paint_sensitive_regions(&mut frame, &tree, &[Some([0, 0, 200, 120]), Some([20, 30, 80, 24])], None, &[1], true).unwrap();
        assert_eq!(count, 1);
        let idx = (40 * 200 + 50) * 4;
        assert_eq!(&frame.pixels[idx..idx + 4], &MASK_RGBA);
    }

    #[test]
    fn masks_thai_adjacent_and_thai_numeral_sensitive_numbers_without_false_positives() {
        let cases = [
            ("โอนเงิน4532-1234-5678-9010", "4532"),
            ("ติดต่อกลับ081-234-5678", "234"),
            ("ติดต่อ +66 81-234-5678ค่ะ", "5678"),
            ("รหัส1-1007-01234-56-1", "01234"),
            ("เลข1100701234561", "11007"),
            ("บัญชี123-4-56789-0", "56789"),
            ("บัตรประชาชน ๑-๑๐๐๗-๐๑๒๓๔-๕๖-๑", "๑๐๐๗"),
            ("โทร ๐๘๑-๒๓๔-๕๖๗๘", "๕๖๗๘"),
            ("หมายเลข ４５３２-１２３４-５６７８-９０１０", "４５３２"),
        ];
        for (input, forbidden) in cases {
            let (masked, hit) = mask_text(input);
            assert!(hit, "expected match for {input:?}");
            assert!(!masked.contains(forbidden), "{forbidden:?} leaked in {masked:?} from {input:?}");
            assert!(masked.contains("[hidden:"), "{masked:?}");
        }
        // Non-sensitive Thai numeral text must stay completely untouched.
        let (safe, hit) = mask_text("ราคา ๕๐๐ บาท");
        assert!(!hit && safe == "ราคา ๕๐๐ บาท", "{safe:?}");
    }

    #[test]
    fn masks_static_text_and_adjacent_sibling_sensitive_fields() {
        use std::sync::Arc;
        let mut nodes = vec![
            Node {
                depth: 1,
                role: "AXStaticText".into(),
                subrole: String::new(),
                label: "Password".into(),
                value: Some("secret123".into()),
                enabled: true,
                address: None,
                handle: Arc::new(1usize),
            },
            Node {
                depth: 1,
                role: "AXStaticText".into(),
                subrole: String::new(),
                label: "Bank Account".into(),
                value: None,
                enabled: true,
                address: None,
                handle: Arc::new(2usize),
            },
            Node {
                depth: 1,
                role: "AXStaticText".into(),
                subrole: String::new(),
                label: "0123456789".into(),
                value: None,
                enabled: true,
                address: None,
                handle: Arc::new(3usize),
            },
            Node {
                depth: 1,
                role: "AXButton".into(),
                subrole: String::new(),
                label: "Continue".into(),
                value: None,
                enabled: true,
                address: None,
                handle: Arc::new(4usize),
            },
        ];
        let sens = mask_nodes(&mut nodes);
        assert!(sens.contains(&0) && sens.contains(&2), "{sens:?}");
        assert!(!sens.contains(&3), "button after sensitive field must stay readable");
        assert_eq!(nodes[0].value.as_deref(), Some("[hidden]"));
        assert_eq!(nodes[2].label, "[hidden]");
        assert_eq!(nodes[3].label, "Continue");
    }

    #[test]
    fn masks_labeled_account_split_across_label_and_value_without_false_positives() {
        use std::sync::Arc;
        let mut nodes = vec![
            Node {
                depth: 1,
                role: "AXTextField".into(),
                subrole: String::new(),
                label: "Account".into(),
                value: Some("9876543210".into()),
                enabled: true,
                address: None,
                handle: Arc::new(1usize),
            },
            Node {
                depth: 1,
                role: "AXTextField".into(),
                subrole: String::new(),
                label: "Order".into(),
                value: Some("1042".into()),
                enabled: true,
                address: None,
                handle: Arc::new(2usize),
            },
        ];
        let sens = mask_nodes(&mut nodes);
        assert_eq!(sens, vec![0]);
        assert!(!nodes[0].value.as_deref().unwrap().contains("987654"));
        assert!(nodes[0].value.as_deref().unwrap().contains("[hidden:"));
        assert_eq!(nodes[1].value.as_deref(), Some("1042"));
    }

    #[test]
    fn masks_non_digit_value_in_sensitive_labeled_field() {
        use std::sync::Arc;
        let mut nodes = vec![Node {
            depth: 1,
            role: "AXTextField".into(),
            subrole: String::new(),
            label: "Password".into(),
            value: Some("open-sesame".into()),
            enabled: true,
            address: None,
            handle: Arc::new(1usize),
        }];
        let sens = mask_nodes(&mut nodes);
        assert_eq!(sens, vec![0]);
        assert_eq!(nodes[0].value.as_deref(), Some("[hidden]"));
    }

    #[test]
    fn copied_code_opens_no_network_connection() {
        let src = include_str!("privacy.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl"] {
            assert!(!code.contains(banned), "unexpected network token {banned} in privacy.rs");
        }
    }
}
