//! On-device Apple Vision link & barcode second net for window pictures (item 408, `docs/computer-use.md`).
//!
//! Catches approval links (`LINK_PATHS`: `/approve/`, `/delete/`, `/join/`, including percent-encoded and escaped
//! forms) that the accessibility tree does not hold — such as a photo of a chat, canvas text, half-scrolled-out URLs,
//! or a QR code — using macOS's `Vision.framework` (`VNImageRequestHandler`, `VNRecognizeTextRequest`,
//! `VNDetectBarcodesRequest`) declared directly via `objc2` with zero new crates.
//!
//! - Runs strictly on the Mac (zero network calls) with a hard 1-second timeout.
//! - Fails closed: if Vision cannot run, errors, panics, or exceeds 1 second, returns `Err` so no picture leaves the app.

#[cfg(any(target_os = "macos", test))]
use super::privacy::mask_text;
#[cfg(any(target_os = "macos", test))]
use super::room::{clean, fold_latin_confusables, hide_links, link_full_spans};

/// Hard cap on the Vision link/barcode scan: if it takes longer than one second, send no picture.
pub const VISION_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(1);

#[cfg(any(target_os = "macos", test))]
fn looks_like_token(tok: &str) -> bool {
    tok.len() >= 8
        || (tok.len() >= 4
            && tok.chars().any(|c| c.is_ascii_digit() || c == '_' || c == '-' || c == '%' || c.is_ascii_uppercase()))
}

/// True when `text` recognized by Vision holds a `LINK_PATHS` approval link (including percent-encoded/escaped forms,
/// left-edge clipped links whose leading `/` scrolled out of the image at `at_left_edge`, or clipped stems inside an
/// inset scrolled pane).
#[cfg(any(target_os = "macos", test))]
pub(crate) fn vision_text_has_link(text: &str, at_left_edge: bool) -> bool {
    if text.trim().is_empty() {
        return false;
    }
    // Strip invisible format characters and fold single-character Latin lookalikes (e.g. Cyrillic/Greek OCR
    // confusables) before checking link paths and clipped stems so neither hides an approval link.
    let folded = fold_latin_confusables(&clean(text));
    let text = folded.as_str();
    if hide_links(text) != text || !link_full_spans(text).is_empty() {
        return true;
    }
    // OCR occasionally inserts a space right around `/` in small URLs (e.g. "/ approve / TOKEN"): check compact text.
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if compact != text && (hide_links(&compact) != compact || !link_full_spans(&compact).is_empty()) {
        return true;
    }
    // Strip leading non-alphanumeric border artifacts (e.g. "| pprove/TOK" from a chat bubble edge) when checking
    // left-clipped stems.
    let trimmed = compact.trim_start_matches(|c: char| !c.is_ascii_alphanumeric() && c != '/' && c != '\\' && c != '%');
    if at_left_edge {
        // When a link is half scrolled out on the left edge of the window (e.g. "approve/TOKEN" or "pprove/TOKEN"),
        // test whether prepending `/` (or the clipped prefix of `approve`/`delete`/`join`) forms a `LINK_PATHS` link.
        for candidate_base in [compact.as_str(), trimmed] {
            for prefix in ["/", "/a", "/ap", "/app", "/appr", "/appro", "/d", "/de", "/del", "/dele", "/j", "/jo"] {
                let candidate = format!("{prefix}{candidate_base}");
                if hide_links(&candidate) != candidate {
                    return true;
                }
            }
        }
    } else {
        // Inside an inset scrolled pane (vx > 0.04), clipped stems like "pprove/<tok>", "rove/<tok>", "elete/<tok>",
        // "oin/<tok>" and unslashed "approve/<tok>" match when followed by a token-like suffix (avoiding prose like
        // "approve/reject").
        let lower = trimmed.to_ascii_lowercase();
        for clipped in ["pprove/", "elete/"] {
            if let Some(rest) = lower.strip_prefix(clipped) {
                let tok_len = rest.bytes().take_while(|b| b.is_ascii_alphanumeric() || b"-._~%".contains(b)).count();
                if tok_len >= 3 {
                    return true;
                }
            }
        }
        for short_clipped in ["prove/", "rove/", "ove/", "lete/", "ete/", "oin/"] {
            if let Some(rest) = lower.strip_prefix(short_clipped) {
                let raw_rest = &trimmed[short_clipped.len()..];
                let tok: &str = raw_rest.split(|c: char| !(c.is_ascii_alphanumeric() || "-._~%".contains(c))).next().unwrap_or("");
                if !rest.is_empty() && looks_like_token(tok) {
                    return true;
                }
            }
        }
        for bare in ["approve/", "delete/", "join/"] {
            if let Some(pos) = lower.find(bare) {
                if pos == 0 || !trimmed.as_bytes()[pos - 1].is_ascii_alphanumeric() {
                    let raw_rest = &trimmed[pos + bare.len()..];
                    let tok: &str = raw_rest.split(|c: char| !(c.is_ascii_alphanumeric() || "-._~%".contains(c))).next().unwrap_or("");
                    if looks_like_token(tok) {
                        return true;
                    }
                }
            }
        }
    }
    false
}

/// True when a barcode payload holds an approval link or a sensitive number (card, bank account, national ID, phone),
/// checking both raw text and invisible-char-cleaned / Latin-lookalike-folded text.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn barcode_payload_sensitive(payload: &str) -> bool {
    vision_text_has_link(payload, false)
        || mask_text(payload).1
        || mask_text(&fold_latin_confusables(&clean(payload))).1
}

/// Converts a Vision normalized bottom-left `CGRect` `(vx, vy, vw, vh)` into a padded global Quartz rect inside
/// `region = [rx, ry, rw, rh]`.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn vision_box_to_global(vx: f64, vy: f64, vw: f64, vh: f64, region: [f64; 4], pad_pt: f64) -> [f64; 4] {
    let [rx, ry, rw, rh] = region;
    let x = rx + vx * rw - pad_pt;
    let y = ry + (1.0 - vy - vh) * rh - pad_pt;
    let w = (vw * rw).max(1.0) + 2.0 * pad_pt;
    let h = (vh * rh).max(1.0) + 2.0 * pad_pt;
    [x, y, w, h]
}

/// Groups observations into horizontal reading lines using strictly transitive total-order sorting (never panics on
/// staggered multi-column layouts).
#[cfg(any(target_os = "macos", test))]
fn group_reading_lines(obs: &[(String, [f64; 4])]) -> Vec<Vec<usize>> {
    let mut by_y: Vec<usize> = (0..obs.len()).collect();
    // Strict total order: higher Vision `y` (nearer top of image) first, then smaller `x` first.
    by_y.sort_by(|&a, &b| obs[b].1[1].total_cmp(&obs[a].1[1]).then_with(|| obs[a].1[0].total_cmp(&obs[b].1[0])));
    let mut lines: Vec<(f64, f64, Vec<usize>)> = Vec::new();
    for idx in by_y {
        let [_, vy, _, vh] = obs[idx].1;
        if let Some((anchor_y, anchor_h, members)) = lines.last_mut() {
            if (vy - *anchor_y).abs() <= anchor_h.max(vh) * 0.6 {
                *anchor_h = anchor_h.max(vh);
                members.push(idx);
                continue;
            }
        }
        lines.push((vy, vh, vec![idx]));
    }
    let mut out = Vec::with_capacity(lines.len());
    for (_, _, mut members) in lines {
        members.sort_by(|&a, &b| obs[a].1[0].total_cmp(&obs[b].1[0]));
        out.push(members);
    }
    out
}

/// Checks a sequence of observation indices joined without whitespace for both full `LINK_PATHS` links and clipped
/// left-edge/inset-pane links, flagging every contributing observation.
#[cfg(any(target_os = "macos", test))]
fn flag_joined_sequence(obs: &[(String, [f64; 4])], seq: &[usize], flagged: &mut [bool]) {
    let mut joined = String::new();
    let mut spans: Vec<(usize, usize, usize)> = Vec::new();
    for &idx in seq {
        let piece: String = obs[idx].0.chars().filter(|c| !c.is_whitespace()).collect();
        if piece.is_empty() {
            continue;
        }
        let start = joined.len();
        joined.push_str(&piece);
        spans.push((idx, start, joined.len()));
    }
    if spans.is_empty() {
        return;
    }
    for (ms, me) in link_full_spans(&joined) {
        for &(idx, ps, pe) in &spans {
            if ps < me && pe > ms {
                flagged[idx] = true;
            }
        }
    }
    // Also catch split + left-clipped links (e.g. box 1 at x<=0.04 reads "approve/" and box 2 reads "SECRET123").
    let first_at_left = spans.first().is_some_and(|&(idx, _, _)| obs[idx].1[0] <= 0.04);
    if spans.len() >= 2 && vision_text_has_link(&joined, first_at_left) {
        // Flag only the minimal adjacent window(s) that match, avoiding painting unrelated distant boxes on the line.
        for start_i in 0..spans.len() {
            for end_i in (start_i + 1)..spans.len() {
                let sub = &joined[spans[start_i].1..spans[end_i].2];
                let sub_left = obs[spans[start_i].0].1[0] <= 0.04;
                if vision_text_has_link(sub, sub_left) {
                    let left_alone = vision_text_has_link(&joined[spans[start_i].1..spans[end_i - 1].2], sub_left);
                    let right_alone = vision_text_has_link(&joined[spans[start_i + 1].1..spans[end_i].2], obs[spans[start_i + 1].0].1[0] <= 0.04);
                    if !left_alone && !right_alone {
                        for &(idx, _, _) in &spans[start_i..=end_i] {
                            flagged[idx] = true;
                        }
                    }
                }
            }
        }
    }
}

/// Checks a same-line horizontal run joined by single spaces with `privacy::mask_text` so sensitive numbers (cards,
/// bank accounts, national IDs, phones) split across adjacent OCR boxes on one line are painted as defense in depth.
#[cfg(any(target_os = "macos", test))]
fn flag_joined_sensitive_numbers(obs: &[(String, [f64; 4])], seq: &[usize], flagged: &mut [bool]) {
    if seq.len() < 2 {
        return;
    }
    let mut joined = String::new();
    let mut spans: Vec<(usize, usize, usize)> = Vec::new();
    for &idx in seq {
        let piece = obs[idx].0.trim();
        if piece.is_empty() {
            continue;
        }
        if !joined.is_empty() {
            joined.push(' ');
        }
        let start = joined.len();
        joined.push_str(piece);
        spans.push((idx, start, joined.len()));
    }
    if spans.len() < 2 || !mask_text(&joined).1 {
        return;
    }
    for start_i in 0..spans.len() {
        for end_i in (start_i + 1)..spans.len() {
            let sub = &joined[spans[start_i].1..spans[end_i].2];
            if mask_text(sub).1 {
                let left_alone = mask_text(&joined[spans[start_i].1..spans[end_i - 1].2]).1;
                let right_alone = mask_text(&joined[spans[start_i + 1].1..spans[end_i].2]).1;
                if !left_alone && !right_alone {
                    for &(idx, _, _) in &spans[start_i..=end_i] {
                        flagged[idx] = true;
                    }
                }
            }
        }
    }
}

/// Given `(text, normalized_rect)` observations in arbitrary order, returns the global-point rects of every observation
/// that holds a `LINK_PATHS` link or sensitive number (card, bank account, national ID, phone) alone or joined across
/// neighbouring observations (same-line splits, wrapped lines, split+clipped links, and vertically adjacent same-column
/// wraps even when a sidebar/timestamp column interleaves).
#[cfg(any(target_os = "macos", test))]
pub(crate) fn link_rects_from_observations(obs: &[(String, [f64; 4])], region: [f64; 4], pad_pt: f64) -> Vec<[f64; 4]> {
    if obs.is_empty() {
        return Vec::new();
    }
    let lines = group_reading_lines(obs);
    let mut flagged = vec![false; obs.len()];

    struct LineRun {
        indices: Vec<usize>,
        x0: f64,
        x1: f64,
        y_bot: f64,
        y_top: f64,
        max_h: f64,
    }

    // Split each reading line into horizontal column runs (breaking on wide column gutters > 12% of frame width so
    // a sidebar/timestamp column does not merge with a chat pane on the same horizontal line).
    let mut line_runs: Vec<Vec<LineRun>> = Vec::with_capacity(lines.len());
    for line in &lines {
        let mut runs: Vec<LineRun> = Vec::new();
        for &idx in line {
            let [vx, vy, vw, vh] = obs[idx].1;
            let vx1 = vx + vw;
            let vy1 = vy + vh;
            if let Some(last) = runs.last_mut() {
                if vx - last.x1 <= 0.12 {
                    last.indices.push(idx);
                    last.x1 = last.x1.max(vx1);
                    last.y_bot = last.y_bot.min(vy);
                    last.y_top = last.y_top.max(vy1);
                    last.max_h = last.max_h.max(vh);
                    continue;
                }
            }
            runs.push(LineRun { indices: vec![idx], x0: vx, x1: vx1, y_bot: vy, y_top: vy1, max_h: vh });
        }
        line_runs.push(runs);
    }

    // 1. Individual boxes (links AND sensitive numbers) and 2. same-line horizontal column runs.
    for runs in &line_runs {
        for run in runs {
            for &idx in &run.indices {
                let (ref text, [vx, _, _, _]) = obs[idx];
                if vision_text_has_link(text, vx <= 0.04) || mask_text(text).1 {
                    flagged[idx] = true;
                }
            }
            if run.indices.len() >= 2 {
                flag_joined_sequence(obs, &run.indices, &mut flagged);
                flag_joined_sensitive_numbers(obs, &run.indices, &mut flagged);
            }
        }
    }

    // 3. Column-aligned vertically adjacent wraps (up to 3 consecutive close lines in the same column, skipping
    //    interleaved sidebar/timestamp lines in other columns and stopping across blank paragraph gaps > 1.5x height).
    for i in 0..line_runs.len() {
        for start_run in &line_runs[i] {
            let mut seq = start_run.indices.clone();
            let mut cur_x0 = start_run.x0;
            let mut cur_x1 = start_run.x1;
            let mut cur_y_bot = start_run.y_bot;
            let mut cur_h = start_run.max_h;
            let mut added_lines = 0usize;
            for below in &line_runs[(i + 1)..] {
                if added_lines >= 2 {
                    break;
                }
                let mut matched_in_col = false;
                let mut chained = false;
                for next in below {
                    if next.x0 < cur_x1 && cur_x0 < next.x1 {
                        matched_in_col = true;
                        let gap = cur_y_bot - next.y_top;
                        if gap <= cur_h.max(next.max_h).max(0.03) * 1.5 {
                            seq.extend_from_slice(&next.indices);
                            cur_x0 = cur_x0.min(next.x0);
                            cur_x1 = cur_x1.max(next.x1);
                            cur_y_bot = next.y_bot;
                            cur_h = next.max_h;
                            added_lines += 1;
                            chained = true;
                            flag_joined_sequence(obs, &seq, &mut flagged);
                            break;
                        }
                    }
                }
                if matched_in_col && !chained {
                    break;
                }
            }
        }
    }

    let mut rects = Vec::new();
    for (i, &hit) in flagged.iter().enumerate() {
        if hit {
            let [vx, vy, vw, vh] = obs[i].1;
            rects.push(vision_box_to_global(vx, vy, vw, vh, region, pad_pt));
        }
    }
    rects
}

#[cfg(target_os = "macos")]
pub mod macos {
    #[cfg(test)]
    use std::ffi::c_void;
    use std::ffi::CStr;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, OnceLock};
    use std::time::Duration;

    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject, Bool};

    use super::super::capture::macos::{with_rgba_cgimage, ScRect};
    use super::super::capture::RgbaFrame;
    use super::{barcode_payload_sensitive, link_rects_from_observations, vision_box_to_global};

    const TEXT_PAD_PT: f64 = 5.0;
    const BARCODE_PAD_PT: f64 = 8.0;
    /// Cap on concurrent Vision worker threads so repeated timeouts cannot accumulate unbounded threads/buffers.
    const MAX_CONCURRENT_VISION_SCANS: usize = 2;
    static ACTIVE_VISION_SCANS: AtomicUsize = AtomicUsize::new(0);

    #[link(name = "Vision", kind = "framework")]
    extern "C" {}

    fn ensure_vision_loaded() -> bool {
        static LOADED: OnceLock<bool> = OnceLock::new();
        *LOADED.get_or_init(|| {
            if AnyClass::get(c"VNImageRequestHandler").is_some() {
                return true;
            }
            let p = c"/System/Library/Frameworks/Vision.framework/Vision";
            let h = unsafe { libc::dlopen(p.as_ptr(), libc::RTLD_LAZY) };
            !h.is_null() && AnyClass::get(c"VNImageRequestHandler").is_some()
        })
    }

    struct OwnedObj(*mut AnyObject);
    impl Drop for OwnedObj {
        fn drop(&mut self) {
            if !self.0.is_null() {
                let _: () = unsafe { msg_send![self.0, release] };
            }
        }
    }

    unsafe fn nsstring_to_rust(ns: *mut AnyObject) -> Option<String> {
        if ns.is_null() {
            return None;
        }
        let utf8: *const std::os::raw::c_char = msg_send![ns, UTF8String];
        if utf8.is_null() {
            return None;
        }
        Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
    }

    fn run_vision_raw(frame: &RgbaFrame) -> Result<(Vec<(String, [f64; 4])>, Vec<(String, [f64; 4])>), String> {
        if !frame.valid() {
            return Err("picture link check failed: invalid image frame".into());
        }
        if !ensure_vision_loaded() {
            return Err("Apple Vision is unavailable on this Mac, so no picture was sent.".into());
        }
        // Catch both Objective-C `NSException`s (via `objc2::exception::catch`, since `objc2` enables `exception` and
        // not `catch-all`) and any Rust panics so Vision failures always fail closed cleanly without aborting.
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            unsafe {
                objc2::exception::catch(std::panic::AssertUnwindSafe(|| {
                    autoreleasepool(|_| {
                        let handler_cls = AnyClass::get(c"VNImageRequestHandler").ok_or("VNImageRequestHandler unavailable")?;
                        let text_cls = AnyClass::get(c"VNRecognizeTextRequest").ok_or("VNRecognizeTextRequest unavailable")?;
                        let barcode_cls = AnyClass::get(c"VNDetectBarcodesRequest").ok_or("VNDetectBarcodesRequest unavailable")?;
                        let dict_cls = AnyClass::get(c"NSDictionary").ok_or("NSDictionary unavailable")?;
                        let array_cls = AnyClass::get(c"NSArray").ok_or("NSArray unavailable")?;
                        let nsstring_cls = AnyClass::get(c"NSString").ok_or("NSString unavailable")?;

                        with_rgba_cgimage(frame, |cg_img| -> Result<(Vec<(String, [f64; 4])>, Vec<(String, [f64; 4])>), String> {
                            let empty_dict: *mut AnyObject = msg_send![dict_cls, dictionary];
                            let handler_alloc: *mut AnyObject = msg_send![handler_cls, alloc];
                            let handler_ptr: *mut AnyObject = msg_send![handler_alloc, initWithCGImage: cg_img, options: empty_dict];
                            if handler_ptr.is_null() {
                                return Err("Vision could not read the picture, so no picture was sent.".into());
                            }
                            let _handler = OwnedObj(handler_ptr);

                            // Configure VNRecognizeTextRequest: accurate level, ASCII/en-US, language correction OFF so
                            // random approval tokens and percent-escapes are never altered.
                            let text_alloc: *mut AnyObject = msg_send![text_cls, alloc];
                            let text_ptr: *mut AnyObject = msg_send![text_alloc, init];
                            if text_ptr.is_null() {
                                return Err("Vision text request could not start, so no picture was sent.".into());
                            }
                            let _text_req = OwnedObj(text_ptr);
                            let _: () = msg_send![text_ptr, setRecognitionLevel: 0isize];
                            let _: () = msg_send![text_ptr, setUsesLanguageCorrection: Bool::NO];
                            let en_us: *mut AnyObject = msg_send![nsstring_cls, stringWithUTF8String: c"en-US".as_ptr()];
                            if !en_us.is_null() {
                                let langs: *mut AnyObject = msg_send![array_cls, arrayWithObject: en_us];
                                if !langs.is_null() {
                                    let _: () = msg_send![text_ptr, setRecognitionLanguages: langs];
                                }
                            }

                            // Configure VNDetectBarcodesRequest for QR codes and other 2D/1D codes.
                            let barcode_alloc: *mut AnyObject = msg_send![barcode_cls, alloc];
                            let barcode_ptr: *mut AnyObject = msg_send![barcode_alloc, init];
                            if barcode_ptr.is_null() {
                                return Err("Vision barcode request could not start, so no picture was sent.".into());
                            }
                            let _barcode_req = OwnedObj(barcode_ptr);

                            let reqs_one: *mut AnyObject = msg_send![array_cls, arrayWithObject: text_ptr];
                            let reqs: *mut AnyObject = msg_send![reqs_one, arrayByAddingObject: barcode_ptr];
                            let mut err: *mut AnyObject = std::ptr::null_mut();
                            let ok: Bool = msg_send![handler_ptr, performRequests: reqs, error: &mut err];
                            if !ok.as_bool() || !err.is_null() {
                                return Err("Vision could not scan the picture for links, so no picture was sent.".into());
                            }

                            let mut texts = Vec::new();
                            let t_results: *mut AnyObject = msg_send![text_ptr, results];
                            if !t_results.is_null() {
                                let n: usize = msg_send![t_results, count];
                                for i in 0..n {
                                    let obs: *mut AnyObject = msg_send![t_results, objectAtIndex: i];
                                    if obs.is_null() {
                                        continue;
                                    }
                                    let bbox: ScRect = msg_send![obs, boundingBox];
                                    let cands: *mut AnyObject = msg_send![obs, topCandidates: 1usize];
                                    if cands.is_null() {
                                        continue;
                                    }
                                    let first: *mut AnyObject = msg_send![cands, firstObject];
                                    if first.is_null() {
                                        continue;
                                    }
                                    let ns: *mut AnyObject = msg_send![first, string];
                                    if let Some(s) = nsstring_to_rust(ns) {
                                        // Even with `en-US` requested and language correction off, Apple Vision can
                                        // return Cyrillic or Greek visual lookalikes (such as `Х` for `X`) on isolated
                                        // uppercase token fragments; fold them to ASCII Latin here as well.
                                        texts.push((
                                            super::fold_latin_confusables(&s),
                                            [bbox.origin.x, bbox.origin.y, bbox.size.width, bbox.size.height],
                                        ));
                                    }
                                }
                            }

                            let mut barcodes = Vec::new();
                            let b_results: *mut AnyObject = msg_send![barcode_ptr, results];
                            if !b_results.is_null() {
                                let n: usize = msg_send![b_results, count];
                                for i in 0..n {
                                    let obs: *mut AnyObject = msg_send![b_results, objectAtIndex: i];
                                    if obs.is_null() {
                                        continue;
                                    }
                                    let bbox: ScRect = msg_send![obs, boundingBox];
                                    let payload: *mut AnyObject = msg_send![obs, payloadStringValue];
                                    if let Some(s) = nsstring_to_rust(payload) {
                                        barcodes.push((s, [bbox.origin.x, bbox.origin.y, bbox.size.width, bbox.size.height]));
                                    }
                                }
                            }
                            Ok((texts, barcodes))
                        })?
                    })
                }))
            }
            .unwrap_or_else(|_| Err("Vision raised an exception while scanning the picture, so no picture was sent.".into()))
        }))
        .unwrap_or_else(|_| Err("Vision raised an exception while scanning the picture, so no picture was sent.".into()))
    }

    /// Scans `frame` with Apple Vision text + barcode recognition within `budget` (at most 1 second), returning
    /// global-point rectangles for every recognized approval link (`LINK_PATHS`) or QR code carrying one.
    /// Fails closed (`Err`) if Vision cannot run, errors, is saturated by prior timed-out scans, or exceeds `budget`.
    pub fn scan_links_in_frame(frame: &RgbaFrame, budget: Duration) -> Result<Vec<[f64; 4]>, String> {
        let cap = budget.min(super::VISION_TIMEOUT);
        if cap.is_zero() {
            return Err("picture link check timed out after 1 second, so no picture was sent.".into());
        }
        let prev = ACTIVE_VISION_SCANS.fetch_add(1, Ordering::SeqCst);
        if prev >= MAX_CONCURRENT_VISION_SCANS {
            ACTIVE_VISION_SCANS.fetch_sub(1, Ordering::SeqCst);
            return Err("a previous picture link check is still finishing, so no picture was sent.".into());
        }
        struct ActiveGuard;
        impl Drop for ActiveGuard {
            fn drop(&mut self) {
                ACTIVE_VISION_SCANS.fetch_sub(1, Ordering::SeqCst);
            }
        }
        let guard = ActiveGuard;
        let cloned = frame.clone();
        let region = frame.region;
        let (tx, rx) = mpsc::sync_channel(1);
        let spawned = std::thread::Builder::new().name("computer-vision".into()).spawn(move || {
            let _active = guard;
            let res = run_vision_raw(&cloned);
            let _ = tx.send(res);
        });
        if spawned.is_err() {
            return Err("Could not start the picture link check, so no picture was sent.".into());
        }
        let (texts, barcodes) = match rx.recv_timeout(cap) {
            Ok(Ok(pair)) => pair,
            Ok(Err(e)) => return Err(e),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                return Err("picture link check took longer than 1 second, so no picture was sent.".into());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err("picture link check failed unexpectedly, so no picture was sent.".into());
            }
        };

        let mut rects = link_rects_from_observations(&texts, region, TEXT_PAD_PT);
        for (payload, [vx, vy, vw, vh]) in &barcodes {
            if barcode_payload_sensitive(payload) {
                rects.push(vision_box_to_global(*vx, *vy, *vw, *vh, region, BARCODE_PAD_PT));
            }
        }
        Ok(rects)
    }

    /// Test-only helper: runs Vision directly on `frame` and returns every recognized text line and barcode payload
    /// so tests prove zero link tokens are read back from a finished masked PNG.
    #[cfg(test)]
    pub fn read_all_strings(frame: &RgbaFrame) -> Result<Vec<String>, String> {
        let (texts, barcodes) = run_vision_raw(frame)?;
        let mut all: Vec<String> = texts.into_iter().map(|(s, _)| s).collect();
        all.extend(barcodes.into_iter().map(|(s, _)| s));
        Ok(all)
    }

    /// Test-only helper: renders crisp text lines onto an RGBA bitmap using macOS CoreGraphics + CoreText (purely in
    /// memory, zero windows opened) for real Vision OCR tests (single line, split, half-scrolled-out, percent-encoded,
    /// photo-of-chat). Each tuple is `(text, x_px, y_top_px, font_size_pt)`.
    #[cfg(test)]
    pub fn render_text_lines_rgba(
        width: u32,
        height: u32,
        region: [f64; 4],
        bg: [u8; 4],
        lines: &[(&str, f64, f64, f64)],
        photo_style: bool,
    ) -> RgbaFrame {
        use core_foundation::base::{CFTypeRef, TCFType};
        use core_foundation::string::{CFString, CFStringRef};

        use super::super::capture::macos::{ScPoint, ScRect, ScSize, RGBA8_BITMAP_INFO};

        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGColorSpaceCreateDeviceRGB() -> *const c_void;
            fn CGColorSpaceRelease(space: *const c_void);
            fn CGBitmapContextCreate(
                data: *mut c_void,
                width: usize,
                height: usize,
                bits_per_component: usize,
                bytes_per_row: usize,
                space: *const c_void,
                bitmap_info: u32,
            ) -> *const c_void;
            fn CGContextRelease(ctx: *const c_void);
            fn CGContextSetRGBFillColor(ctx: *const c_void, r: f64, g: f64, b: f64, a: f64);
            fn CGContextFillRect(ctx: *const c_void, rect: ScRect);
            fn CGContextSetTextPosition(ctx: *const c_void, x: f64, y: f64);
            fn CGContextSetTextDrawingMode(ctx: *const c_void, mode: i32);
        }

        #[link(name = "CoreText", kind = "framework")]
        extern "C" {
            fn CTFontCreateWithName(name: CFStringRef, size: f64, matrix: *const c_void) -> CFTypeRef;
            fn CTLineCreateWithAttributedString(attr_string: CFTypeRef) -> CFTypeRef;
            fn CTLineDraw(line: CFTypeRef, ctx: *const c_void);
            static kCTFontAttributeName: CFStringRef;
            static kCTForegroundColorFromContextAttributeName: CFStringRef;
        }

        #[link(name = "CoreFoundation", kind = "framework")]
        extern "C" {
            fn CFDictionaryCreate(
                allocator: *const c_void,
                keys: *const *const c_void,
                values: *const *const c_void,
                num_values: isize,
                key_callbacks: *const c_void,
                value_callbacks: *const c_void,
            ) -> CFTypeRef;
            fn CFAttributedStringCreate(allocator: *const c_void, string: CFStringRef, attributes: CFTypeRef) -> CFTypeRef;
            fn CFRelease(cf: CFTypeRef);
            static kCFBooleanTrue: CFTypeRef;
            static kCFTypeDictionaryKeyCallBacks: c_void;
            static kCFTypeDictionaryValueCallBacks: c_void;
        }

        let w = width as usize;
        let h = height as usize;
        let stride = w * 4;
        let mut pixels = vec![0u8; stride * h];
        for y in 0..h {
            for x in 0..w {
                let idx = (y * w + x) * 4;
                if photo_style {
                    // Subtle warm photo background + rounded chat-bubble feel without obscuring dark ink.
                    let shade = ((x + y) % 7) as i16 - 3;
                    pixels[idx] = (bg[0] as i16 + shade).clamp(0, 255) as u8;
                    pixels[idx + 1] = (bg[1] as i16 + shade).clamp(0, 255) as u8;
                    pixels[idx + 2] = (bg[2] as i16 + shade).clamp(0, 255) as u8;
                    pixels[idx + 3] = 255;
                } else {
                    pixels[idx..idx + 4].copy_from_slice(&bg);
                }
            }
        }

        unsafe {
            let space = CGColorSpaceCreateDeviceRGB();
            let ctx = CGBitmapContextCreate(pixels.as_mut_ptr() as *mut c_void, w, h, 8, stride, space, RGBA8_BITMAP_INFO);
            CGColorSpaceRelease(space);
            if photo_style {
                // Draw a light chat-message bubble box so it resembles a screenshot/photo of a chat.
                CGContextSetRGBFillColor(ctx, 0.97, 0.98, 0.95, 1.0);
                CGContextFillRect(
                    ctx,
                    ScRect {
                        origin: ScPoint { x: 24.0, y: 24.0 },
                        size: ScSize { width: (w as f64 - 48.0).max(1.0), height: (h as f64 - 48.0).max(1.0) },
                    },
                );
            }
            CGContextSetRGBFillColor(ctx, 0.05, 0.05, 0.08, 1.0);
            CGContextSetTextDrawingMode(ctx, 0); // kCGTextFill

            let font_name = CFString::new("Helvetica");
            for &(text, x, y_top, size) in lines {
                let font = CTFontCreateWithName(font_name.as_concrete_TypeRef(), size, std::ptr::null());
                let keys = [kCTFontAttributeName as *const c_void, kCTForegroundColorFromContextAttributeName as *const c_void];
                let vals = [font as *const c_void, kCFBooleanTrue as *const c_void];
                let attrs = CFDictionaryCreate(
                    std::ptr::null(),
                    keys.as_ptr(),
                    vals.as_ptr(),
                    2,
                    &kCFTypeDictionaryKeyCallBacks as *const c_void,
                    &kCFTypeDictionaryValueCallBacks as *const c_void,
                );
                let cf_str = CFString::new(text);
                let attr_str = CFAttributedStringCreate(std::ptr::null(), cf_str.as_concrete_TypeRef(), attrs);
                let line = CTLineCreateWithAttributedString(attr_str);
                // CoreGraphics origin is bottom-left; convert top-down y_top to baseline y.
                let baseline_y = (h as f64) - y_top - size;
                CGContextSetTextPosition(ctx, x, baseline_y);
                CTLineDraw(line, ctx);
                CFRelease(line);
                CFRelease(attr_str);
                CFRelease(attrs);
                CFRelease(font);
            }
            CGContextRelease(ctx);
        }

        RgbaFrame { width, height, region, pixels }
    }

    /// Test-only helper: renders a real scannable QR code (via macOS CoreImage `CIQRCodeGenerator`, zero crates) into
    /// an RGBA window frame so Vision's `VNDetectBarcodesRequest` detects and paints real QR codes.
    #[cfg(test)]
    pub fn render_qr_rgba(width: u32, height: u32, region: [f64; 4], payload: &str, qr_x: usize, qr_y: usize, qr_size: usize) -> RgbaFrame {
        use super::super::capture::macos::{cgimage_to_rgba, release_cgimage, CGImageRef};

        let mut frame = RgbaFrame::new_solid(width, height, region, [245, 245, 245, 255]);
        let ci_path = c"/System/Library/Frameworks/CoreImage.framework/CoreImage";
        unsafe {
            let _ = libc::dlopen(ci_path.as_ptr(), libc::RTLD_LAZY);
        }
        autoreleasepool(|_| unsafe {
            let filter_cls = AnyClass::get(c"CIFilter").expect("CIFilter");
            let ctx_cls = AnyClass::get(c"CIContext").expect("CIContext");
            let nsstr_cls = AnyClass::get(c"NSString").expect("NSString");
            let nsdata_cls = AnyClass::get(c"NSData").expect("NSData");
            let filter_name: *mut AnyObject = msg_send![nsstr_cls, stringWithUTF8String: c"CIQRCodeGenerator".as_ptr()];
            let filter: *mut AnyObject = msg_send![filter_cls, filterWithName: filter_name];
            assert!(!filter.is_null(), "CIQRCodeGenerator unavailable");
            let data: *mut AnyObject = msg_send![nsdata_cls, dataWithBytes: payload.as_ptr() as *const c_void, length: payload.len()];
            let key_msg: *mut AnyObject = msg_send![nsstr_cls, stringWithUTF8String: c"inputMessage".as_ptr()];
            let key_corr: *mut AnyObject = msg_send![nsstr_cls, stringWithUTF8String: c"inputCorrectionLevel".as_ptr()];
            let val_m: *mut AnyObject = msg_send![nsstr_cls, stringWithUTF8String: c"M".as_ptr()];
            let _: () = msg_send![filter, setValue: data, forKey: key_msg];
            let _: () = msg_send![filter, setValue: val_m, forKey: key_corr];
            let out_img: *mut AnyObject = msg_send![filter, outputImage];
            assert!(!out_img.is_null(), "CIQRCodeGenerator outputImage was null");
            let extent: ScRect = msg_send![out_img, extent];
            let ci_ctx: *mut AnyObject = msg_send![ctx_cls, context];
            let cg_qr: CGImageRef = msg_send![ci_ctx, createCGImage: out_img, fromRect: extent];
            assert!(!cg_qr.is_null(), "CIContext createCGImage returned null");
            let raw_qr = cgimage_to_rgba(cg_qr, [0.0, 0.0, extent.size.width, extent.size.height]).expect("decode QR bitmap");
            release_cgimage(cg_qr);

            // Nearest-neighbor upscale `raw_qr` cleanly into `(qr_x, qr_y, qr_size, qr_size)` with crisp white quiet zone.
            let pad = 12usize;
            for py in qr_y.saturating_sub(pad)..(qr_y + qr_size + pad).min(height as usize) {
                for px in qr_x.saturating_sub(pad)..(qr_x + qr_size + pad).min(width as usize) {
                    let dst = (py * width as usize + px) * 4;
                    frame.pixels[dst..dst + 4].copy_from_slice(&[255, 255, 255, 255]);
                }
            }
            let qw = raw_qr.width as usize;
            let qh = raw_qr.height as usize;
            for dy in 0..qr_size {
                let sy = (dy * qh) / qr_size;
                let py = qr_y + dy;
                if py >= height as usize {
                    continue;
                }
                for dx in 0..qr_size {
                    let sx = (dx * qw) / qr_size;
                    let px = qr_x + dx;
                    if px >= width as usize {
                        continue;
                    }
                    let src = (sy * qw + sx) * 4;
                    let dst = (py * width as usize + px) * 4;
                    frame.pixels[dst..dst + 4].copy_from_slice(&raw_qr.pixels[src..src + 4]);
                }
            }
        });
        frame
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vision_text_has_link_catches_direct_percent_encoded_and_left_clipped_links() {
        assert!(vision_text_has_link("https://app.manut.xyz/approve/TOK1234", false));
        assert!(vision_text_has_link("https://app.manut.xyz/%61pprove/TOK1234", false));
        assert!(vision_text_has_link("https://app.manut.xyz/delete/DEL99", false));
        assert!(vision_text_has_link("https://app.manut.xyz/join/JOIN55", false));
        // Left-clipped at the image edge:
        assert!(vision_text_has_link("approve/CLIPPED99", true));
        assert!(vision_text_has_link("pprove/CLIPPED99", true));
        // Ordinary text without any link does NOT match:
        assert!(!vision_text_has_link("Hello world, please approve the draft", false));
        assert!(!vision_text_has_link("Order #1042 confirmed", false));
        assert!(!vision_text_has_link("approve/reject", false));
    }

    #[test]
    fn link_rects_from_observations_marks_split_boxes_and_leaves_clean_boxes_unpainted() {
        let region = [100.0, 80.0, 600.0, 400.0];
        let obs = vec![
            ("Safe header".to_string(), [0.1, 0.8, 0.3, 0.08]),
            ("https://app.manut.xyz/ap".to_string(), [0.1, 0.5, 0.35, 0.08]),
            ("prove/SPLIT9988".to_string(), [0.46, 0.5, 0.30, 0.08]),
            ("Safe footer".to_string(), [0.1, 0.2, 0.3, 0.08]),
        ];
        let rects = link_rects_from_observations(&obs, region, 4.0);
        assert_eq!(rects.len(), 2, "must paint ONLY the two split link boxes, got {rects:?}");
    }

    #[test]
    fn vision_masks_split_and_clipped_links_with_cross_script_lookalikes() {
        let region = [100.0, 80.0, 600.0, 400.0];

        // Direct, left-clipped, and inset-clipped links with Cyrillic/Greek/fullwidth lookalikes are caught.
        assert!(vision_text_has_link("https://app.manut.xyz/\u{0430}pprove/K37M9\u{0425}9H74", false));
        assert!(vision_text_has_link("https://app.manut.xyz/app\u{200B}rove/S3cr3t", false));
        assert!(vision_text_has_link("\u{0440}prove/\u{0425}9H74", true));
        assert!(vision_text_has_link("\u{043E}in/\u{041A}37M9", false));
        assert!(vision_text_has_link("\u{FF41}pprove/CLIPPED99", true));
        assert!(!vision_text_has_link("\u{0430}pprove/reject", false));

        // Exact split-token OCR case: right box begins with Cyrillic Х (U+0425) instead of ASCII X.
        let split_cyrillic_token = vec![
            ("Safe summary line".to_string(), [0.05, 0.80, 0.35, 0.06]),
            ("https://app.manut.xyz/join/K37M9".to_string(), [0.05, 0.50, 0.45, 0.06]),
            ("\u{0425}9H74".to_string(), [0.51, 0.50, 0.15, 0.06]),
            ("Safe footer".to_string(), [0.05, 0.20, 0.25, 0.06]),
        ];
        let rects = link_rects_from_observations(&split_cyrillic_token, region, 4.0);
        assert_eq!(rects.len(), 2, "must paint BOTH split link boxes when OCR returns Cyrillic Х: {rects:?}");

        // Split inside path and token with Cyrillic lookalikes on both sides.
        let split_cyrillic_path = vec![
            ("https://app.manut.xyz/\u{0430}pp".to_string(), [0.05, 0.50, 0.35, 0.06]),
            ("r\u{043E}ve/\u{0425}9H74".to_string(), [0.41, 0.50, 0.25, 0.06]),
        ];
        let rects_path = link_rects_from_observations(&split_cyrillic_path, region, 4.0);
        assert_eq!(rects_path.len(), 2, "must paint both split path boxes with Cyrillic lookalikes: {rects_path:?}");

        // Split + left-clipped boxes with lookalike path and token.
        let split_clipped = vec![
            ("\u{0430}pprove/".to_string(), [0.01, 0.50, 0.14, 0.06]),
            ("\u{0425}9H74".to_string(), [0.16, 0.50, 0.16, 0.06]),
            ("Unrelated note".to_string(), [0.10, 0.20, 0.30, 0.06]),
        ];
        let rects_clip = link_rects_from_observations(&split_clipped, region, 4.0);
        assert_eq!(rects_clip.len(), 2, "must paint both split+clipped lookalike boxes: {rects_clip:?}");

        // Barcode payloads with lookalike links, math-alphanumeric card digits, or format-char-interleaved card digits are flagged.
        assert!(barcode_payload_sensitive("https://app.manut.xyz/\u{0430}pprove/K37M9\u{0425}9H74"));
        assert!(barcode_payload_sensitive("\u{1D7D2}\u{1D7D3}\u{1D7D1}\u{1D7D0} \u{1D7CF}\u{1D7D0}\u{1D7D1}\u{1D7D2} \u{1D7D3}\u{1D7D4}\u{1D7D5}\u{1D7D6} \u{1D7D7}\u{1D7CE}\u{1D7CF}\u{1D7CE}"));
        assert!(barcode_payload_sensitive("4532\u{200B}1234\u{200B}5678\u{200B}9014"));
        assert!(barcode_payload_sensitive("4532 \u{200B}1234 \u{200B}5678 \u{200B}9010"));
        assert!(!barcode_payload_sensitive("Order #1042 confirmed"));
    }

    #[test]
    fn link_rects_handles_staggered_layouts_inset_clips_split_clips_and_sidebar_interleaved_wraps() {
        let region = [100.0, 80.0, 600.0, 400.0];

        // 1. Staggered 3-box cycle + 25 staggered multi-column boxes must never panic under total-order sorting.
        let mut staggered = vec![
            ("A".to_string(), [0.20, 0.50, 0.15, 0.10]),
            ("B".to_string(), [0.50, 0.55, 0.15, 0.10]),
            ("C".to_string(), [0.80, 0.60, 0.15, 0.10]),
        ];
        for i in 0..25 {
            staggered.push((format!("cell {i}"), [(i % 5) as f64 * 0.18, 0.10 + (i as f64) * 0.03, 0.15, 0.09]));
        }
        assert!(link_rects_from_observations(&staggered, region, 4.0).is_empty());

        // 2. Inset scrolled pane (vx = 0.30) clipped stems & chat-bubble border prefix.
        assert!(vision_text_has_link("oin/SECRET123", false));
        assert!(vision_text_has_link("rove/SECRET123", false));
        assert!(vision_text_has_link("| pprove/SECRET123", false));
        assert!(!vision_text_has_link("prove/case", false));

        // 3. Split + left-clipped boxes: box 1 at left edge reads "approve/" and box 2 reads "SECRET123".
        let split_clip = vec![
            ("approve/".to_string(), [0.01, 0.50, 0.14, 0.06]),
            ("SECRET123".to_string(), [0.16, 0.50, 0.20, 0.06]),
            ("Unrelated note".to_string(), [0.10, 0.20, 0.30, 0.06]),
        ];
        let rects = link_rects_from_observations(&split_clip, region, 4.0);
        assert_eq!(rects.len(), 2, "must paint both split+left-clipped boxes: {rects:?}");

        // 4. Sidebar/timestamp interleaved in a 2-line wrapped URL (both same-line timestamp and mid-y sidebar).
        let interleaved = vec![
            ("https://app.manut.xyz/approve/".to_string(), [0.35, 0.60, 0.45, 0.05]),
            ("Inbox".to_string(), [0.05, 0.56, 0.12, 0.04]),
            ("10:30".to_string(), [0.05, 0.52, 0.10, 0.05]),
            ("SECRET123".to_string(), [0.35, 0.52, 0.25, 0.05]),
        ];
        let rects_wrap = link_rects_from_observations(&interleaved, region, 4.0);
        assert_eq!(rects_wrap.len(), 2, "must paint both chat-pane lines despite interleaved sidebar/timestamp: {rects_wrap:?}");

        // 5. Wrapped inside path across interleaved timestamp ("/app" + "10:30" + "rove/SECRET123").
        let interleaved_path = vec![
            ("https://app.manut.xyz/app".to_string(), [0.35, 0.60, 0.40, 0.05]),
            ("10:30".to_string(), [0.05, 0.52, 0.10, 0.05]),
            ("rove/SECRET123".to_string(), [0.35, 0.52, 0.30, 0.05]),
        ];
        let rects_path = link_rects_from_observations(&interleaved_path, region, 4.0);
        assert_eq!(rects_path.len(), 2, "must paint both lines when path wraps across timestamp: {rects_path:?}");
    }

    #[test]
    fn vision_ocr_masks_sensitive_numbers_including_unicode_spaces_dashes_and_split_boxes() {
        let region = [100.0, 80.0, 600.0, 400.0];
        let obs = vec![
            // Clean text must remain unpainted.
            ("Order #1042 confirmed".to_string(), [0.10, 0.85, 0.35, 0.05]),
            // Card with NBSP + en dash in a single OCR box.
            ("4532\u{00A0}1234\u{2013}5678\u{202F}9010".to_string(), [0.10, 0.70, 0.45, 0.05]),
            // Phone with non-breaking hyphen in a single OCR box.
            ("081\u{2011}234\u{2011}5678".to_string(), [0.10, 0.55, 0.30, 0.05]),
            // Card split across two adjacent same-line OCR boxes.
            ("4532 1234".to_string(), [0.10, 0.40, 0.18, 0.05]),
            ("5678 9010".to_string(), [0.30, 0.40, 0.18, 0.05]),
            // Clean footer must remain unpainted.
            ("All caught up".to_string(), [0.10, 0.15, 0.25, 0.05]),
        ];
        let rects = link_rects_from_observations(&obs, region, 4.0);
        assert_eq!(rects.len(), 4, "must paint the single card, phone, and both halves of the split card (not clean lines): {rects:?}");
    }

    #[test]
    fn copied_code_opens_no_network_connection() {
        let src = include_str!("vision.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl"] {
            assert!(!code.contains(banned), "unexpected network token {banned} in vision.rs");
        }
    }
}
