//! Single-window ScreenCaptureKit capture, dense luma change detection ([`FrameGate`]), and RGBA/PNG helpers for
//! computer use (item 408, `docs/computer-use.md`).
//!
//! Adapted from Freefall (`walidboulanouar/freefall` at `b619728`, MIT: `app/Sources/FreefallClient/Capture.swift` and
//! `app/Sources/FreefallClient/FrameGate.swift`).
//!
//! On macOS, replaces the deprecated `CGWindowListCreateImage` with ScreenCaptureKit (`SCShareableContent`,
//! `SCContentFilter(desktopIndependentWindow:)`, `SCStreamConfiguration`, `SCScreenshotManager`) declared directly via
//! `objc2` so `Cargo.lock` stays unchanged. Every ScreenCaptureKit call is strictly gated behind
//! `CGPreflightScreenCaptureAccess()` (`mac::screen_granted`) so permission checks never prompt.

/// One captured window or cropped region in tightly packed top-to-bottom RGBA8 pixels.
#[derive(Clone, Debug, PartialEq)]
pub struct RgbaFrame {
    pub width: u32,
    pub height: u32,
    /// Global Quartz point bounds `[x, y, width, height]` represented by this frame.
    pub region: [f64; 4],
    /// Tightly packed RGBA8 pixel data (`width * height * 4` bytes).
    pub pixels: Vec<u8>,
}

impl RgbaFrame {
    #[cfg(test)]
    pub fn new_solid(width: u32, height: u32, region: [f64; 4], rgba: [u8; 4]) -> RgbaFrame {
        let count = (width as usize).saturating_mul(height as usize);
        let mut pixels = Vec::with_capacity(count.saturating_mul(4));
        for _ in 0..count {
            pixels.extend_from_slice(&rgba);
        }
        RgbaFrame { width, height, region, pixels }
    }

    pub fn valid(&self) -> bool {
        self.width > 0
            && self.height > 0
            && self.region[2].is_finite()
            && self.region[3].is_finite()
            && self.region[2] > 0.0
            && self.region[3] > 0.0
            && self.pixels.len() == (self.width as usize).saturating_mul(self.height as usize).saturating_mul(4)
    }

    /// Maps a global Quartz point `(x_pt, y_pt)` inside `self.region` to pixel coordinates `(px, py)`.
    pub fn point_to_pixel(&self, x_pt: f64, y_pt: f64) -> Option<(usize, usize)> {
        if !self.valid() {
            return None;
        }
        let sx = self.width as f64 / self.region[2];
        let sy = self.height as f64 / self.region[3];
        let px = ((x_pt - self.region[0]) * sx).round();
        let py = ((y_pt - self.region[1]) * sy).round();
        if px < 0.0 || py < 0.0 || px >= self.width as f64 || py >= self.height as f64 {
            return None;
        }
        Some((px as usize, py as usize))
    }

    /// Crops `crop_region` (global points) out of `self`, clamped to `self.region`.
    pub fn crop(&self, crop_region: [f64; 4]) -> Option<RgbaFrame> {
        if !self.valid() || crop_region[2] <= 0.0 || crop_region[3] <= 0.0 {
            return None;
        }
        let rx0 = crop_region[0].max(self.region[0]);
        let ry0 = crop_region[1].max(self.region[1]);
        let rx1 = (crop_region[0] + crop_region[2]).min(self.region[0] + self.region[2]);
        let ry1 = (crop_region[1] + crop_region[3]).min(self.region[1] + self.region[3]);
        if rx1 <= rx0 || ry1 <= ry0 {
            return None;
        }
        let sx = self.width as f64 / self.region[2];
        let sy = self.height as f64 / self.region[3];
        let x0 = (((rx0 - self.region[0]) * sx).floor().max(0.0) as usize).min(self.width as usize);
        let y0 = (((ry0 - self.region[1]) * sy).floor().max(0.0) as usize).min(self.height as usize);
        let x1 = (((rx1 - self.region[0]) * sx).ceil().max(0.0) as usize).min(self.width as usize);
        let y1 = (((ry1 - self.region[1]) * sy).ceil().max(0.0) as usize).min(self.height as usize);
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        let cw = x1 - x0;
        let ch = y1 - y0;
        let mut pixels = Vec::with_capacity(cw * ch * 4);
        let stride = self.width as usize * 4;
        for row in y0..y1 {
            let start = row * stride + x0 * 4;
            let end = start + cw * 4;
            pixels.extend_from_slice(&self.pixels[start..end]);
        }
        Some(RgbaFrame {
            width: cw as u32,
            height: ch as u32,
            region: [rx0, ry0, rx1 - rx0, ry1 - ry0],
            pixels,
        })
    }
}

/// Draws a high-contrast target reticle (ring + crosshair) centered on `(x_pt, y_pt)` so a `click_at` ask card clearly
/// shows the exact spot that will be clicked.
pub fn draw_reticle(frame: &mut RgbaFrame, x_pt: f64, y_pt: f64) {
    let Some((cx, cy)) = frame.point_to_pixel(x_pt, y_pt) else { return };
    let w = frame.width as i32;
    let h = frame.height as i32;
    let mut set_px = |x: i32, y: i32, rgba: [u8; 4]| {
        if x >= 0 && y >= 0 && x < w && y < h {
            let idx = ((y as usize) * (frame.width as usize) + (x as usize)) * 4;
            frame.pixels[idx..idx + 4].copy_from_slice(&rgba);
        }
    };
    let cx = cx as i32;
    let cy = cy as i32;
    let white = [255, 255, 255, 255];
    let red = [220, 38, 38, 255];
    // Outer ring (white halo + red core) around radius 10 px.
    for dy in -12..=12 {
        for dx in -12..=12 {
            let d2 = dx * dx + dy * dy;
            if (81..=144).contains(&d2) {
                set_px(cx + dx, cy + dy, if (95..=121).contains(&d2) { red } else { white });
            }
        }
    }
    // Crosshair arms with a 3 px center gap so the target pixel remains visible.
    for d in 3..=16 {
        for (px, py) in [(cx + d, cy), (cx - d, cy), (cx, cy + d), (cx, cy - d)] {
            set_px(px, py - 1, white);
            set_px(px, py + 1, white);
            set_px(px - 1, py, white);
            set_px(px + 1, py, white);
        }
    }
    for d in 3..=16 {
        for (px, py) in [(cx + d, cy), (cx - d, cy), (cx, cy + d), (cx, cy - d)] {
            set_px(px, py, red);
        }
    }
    set_px(cx, cy, red);
}

/// Encodes an [`RgbaFrame`] into a valid standard PNG using uncompressed zlib stored blocks (zero external crates).
pub fn encode_rgba_png(frame: &RgbaFrame) -> Result<Vec<u8>, String> {
    if !frame.valid() {
        return Err("invalid RGBA frame".into());
    }
    let row_bytes = (frame.width as usize) * 4;
    let raw_len = (row_bytes + 1) * (frame.height as usize);
    let mut raw = Vec::with_capacity(raw_len);
    for y in 0..frame.height as usize {
        raw.push(0); // PNG filter type 0 (None)
        let start = y * row_bytes;
        raw.extend_from_slice(&frame.pixels[start..start + row_bytes]);
    }
    // Zlib stream with stored (uncompressed) deflate blocks (max 65535 bytes each).
    let mut zlib = Vec::with_capacity(raw.len() + (raw.len() / 65_535 + 1) * 5 + 6);
    zlib.push(0x78); // CMF: deflate, 32K window
    zlib.push(0x01); // FLG: no preset dict, FCHECK valid (0x7801 % 31 == 0)
    let mut offset = 0;
    while offset < raw.len() {
        let take = (raw.len() - offset).min(65_535);
        let last = if offset + take == raw.len() { 1u8 } else { 0u8 };
        zlib.push(last); // BFINAL | BTYPE=00 (stored)
        let len = take as u16;
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(&raw[offset..offset + take]);
        offset += take;
    }
    if raw.is_empty() {
        zlib.extend_from_slice(&[1, 0, 0, 0xFF, 0xFF]);
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

    let mut out = Vec::with_capacity(zlib.len() + 64);
    out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&frame.width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&frame.height.to_be_bytes());
    ihdr[8] = 8; // bit depth 8
    ihdr[9] = 6; // color type 6 (RGBA)
    write_png_chunk(&mut out, b"IHDR", &ihdr);
    write_png_chunk(&mut out, b"IDAT", &zlib);
    write_png_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

/// Decodes a PNG written by [`encode_rgba_png`] back to `(width, height, rgba_pixels)` for pixel-level verification.
#[cfg(test)]
pub fn decode_stored_png_rgba(png: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    if png.len() < 8 || &png[0..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("not a PNG".into());
    }
    let mut pos = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut zlib = Vec::new();
    while pos + 12 <= png.len() {
        let len = u32::from_be_bytes(png[pos..pos + 4].try_into().unwrap()) as usize;
        let kind = &png[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.checked_add(len).ok_or("bad chunk length")?;
        if data_end + 4 > png.len() {
            return Err("truncated PNG chunk".into());
        }
        let data = &png[data_start..data_end];
        let stored_crc = u32::from_be_bytes(png[data_end..data_end + 4].try_into().unwrap());
        let mut crc_buf = Vec::with_capacity(4 + len);
        crc_buf.extend_from_slice(kind);
        crc_buf.extend_from_slice(data);
        if crc32(&crc_buf) != stored_crc {
            return Err("CRC mismatch".into());
        }
        if kind == b"IHDR" && len == 13 {
            width = u32::from_be_bytes(data[0..4].try_into().unwrap());
            height = u32::from_be_bytes(data[4..8].try_into().unwrap());
            if data[8] != 8 || data[9] != 6 {
                return Err("only 8-bit RGBA PNG supported".into());
            }
        } else if kind == b"IDAT" {
            zlib.extend_from_slice(data);
        } else if kind == b"IEND" {
            break;
        }
        pos = data_end + 4;
    }
    if width == 0 || height == 0 || zlib.len() < 6 {
        return Err("incomplete PNG".into());
    }
    let mut raw = Vec::new();
    let mut z = 2usize;
    let z_end = zlib.len() - 4;
    while z < z_end {
        let hdr = zlib[z];
        if (hdr & 0b110) != 0 {
            return Err("compressed deflate block not supported by stored decoder".into());
        }
        let len = u16::from_le_bytes([zlib[z + 1], zlib[z + 2]]) as usize;
        let nlen = u16::from_le_bytes([zlib[z + 3], zlib[z + 4]]);
        if len as u16 != !nlen || z + 5 + len > z_end {
            return Err("corrupt stored deflate block".into());
        }
        raw.extend_from_slice(&zlib[z + 5..z + 5 + len]);
        z += 5 + len;
        if (hdr & 1) != 0 {
            break;
        }
    }
    let expected_adler = u32::from_be_bytes(zlib[z_end..].try_into().unwrap());
    if adler32(&raw) != expected_adler {
        return Err("adler32 mismatch".into());
    }
    let row_bytes = (width as usize) * 4;
    if raw.len() != (row_bytes + 1) * (height as usize) {
        return Err("raw size mismatch".into());
    }
    let mut pixels = Vec::with_capacity(row_bytes * (height as usize));
    for y in 0..height as usize {
        let off = y * (row_bytes + 1);
        if raw[off] != 0 {
            return Err("unsupported PNG row filter".into());
        }
        pixels.extend_from_slice(&raw[off + 1..off + 1 + row_bytes]);
    }
    Ok((width, height, pixels))
}

fn write_png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let c = crc32(&out[start..]);
    out.extend_from_slice(&c.to_be_bytes());
}

fn adler32(data: &[u8]) -> u32 {
    const MOD: u32 = 65_521;
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % MOD;
        b = (b + a) % MOD;
    }
    (b << 16) | a
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

/// Cheap local change detector for screen frames, lifted from Freefall's `FrameGate.swift`: a dense 256 x 160 luma
/// sample grid per frame; a frame counts as changed when any sample moves past `threshold`. Returns the bounding box
/// `[x, y, w, h]` of changed pixels in frame coordinates.
#[derive(Clone, Debug)]
pub struct FrameGate {
    pub threshold: i32,
    last: Option<Vec<u8>>,
    low: Vec<u8>,
    high: Vec<u8>,
    changed_rects: Option<Vec<[i32; 4]>>,
}

impl Default for FrameGate {
    fn default() -> Self {
        Self::new(6)
    }
}

impl FrameGate {
    pub const COLS: usize = 256;
    pub const ROWS: usize = 160;
    const MAX_RECTS: usize = 512;

    pub fn new(threshold: i32) -> Self {
        FrameGate { threshold, last: None, low: Vec::new(), high: Vec::new(), changed_rects: None }
    }

    #[cfg(test)]
    pub fn changed_rects(&self) -> Option<&[[i32; 4]]> {
        self.changed_rects.as_deref()
    }

    /// Samples a 256 x 160 luma grid from tightly packed RGBA8 pixels.
    pub fn grid_rgba(pixels: &[u8], width: usize, height: usize) -> Vec<u8> {
        let mut out = vec![0u8; Self::COLS * Self::ROWS];
        if width == 0 || height == 0 || pixels.len() < width * height * 4 {
            return out;
        }
        let xs: Vec<usize> = (0..Self::COLS).map(|c| ((c * width + width / 2) / Self::COLS).min(width - 1) * 4).collect();
        let stride = width * 4;
        for r in 0..Self::ROWS {
            let row_off = ((r * height + height / 2) / Self::ROWS).min(height - 1) * stride;
            for c in 0..Self::COLS {
                let o = row_off + xs[c];
                let r_c = pixels[o] as i32;
                let g_c = pixels[o + 1] as i32;
                let b_c = pixels[o + 2] as i32;
                out[r * Self::COLS + c] = ((r_c * 77 + g_c * 150 + b_c * 29) >> 8) as u8;
            }
        }
        out
    }

    /// Feeds a sampled grid; returns `None` when unchanged, or `Some([x, y, w, h])` in frame pixels.
    pub fn feed(&mut self, grid: &[u8], width: i32, height: i32) -> Option<[i32; 4]> {
        if grid.len() != Self::ROWS * Self::COLS {
            self.reset();
            return Some([0, 0, width, height]);
        }
        if self.last.is_none() {
            self.last = Some(grid.to_vec());
            self.low = grid.to_vec();
            self.high = grid.to_vec();
            self.changed_rects = None;
            return Some([0, 0, width, height]);
        }
        if self.last.as_deref() == Some(grid) {
            self.changed_rects = Some(Vec::new());
            return None;
        }
        let mut min_c = usize::MAX;
        let mut min_r = usize::MAX;
        let mut max_c: isize = -1;
        let mut max_r: isize = -1;
        let mut runs: Vec<(usize, usize, usize, usize)> = Vec::new();
        let mut open: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();

        for r in 0..Self::ROWS {
            let mut next = std::collections::HashMap::new();
            let mut start: Option<usize> = None;
            for c in 0..=Self::COLS {
                if c < Self::COLS {
                    let i = r * Self::COLS + c;
                    let v = grid[i];
                    if (v as i32) - (self.low[i] as i32) > self.threshold || (self.high[i] as i32) - (v as i32) > self.threshold {
                        self.low[i] = v;
                        self.high[i] = v;
                        if start.is_none() {
                            start = Some(c);
                        }
                        continue;
                    }
                    if v < self.low[i] {
                        self.low[i] = v;
                    }
                    if v > self.high[i] {
                        self.high[i] = v;
                    }
                }
                let Some(c0) = start.take() else { continue };
                let c1 = c - 1;
                min_c = min_c.min(c0);
                max_c = max_c.max(c1 as isize);
                min_r = min_r.min(r);
                max_r = max_r.max(r as isize);
                if runs.len() > Self::MAX_RECTS {
                    continue;
                }
                if let Some(&idx) = open.get(&c0) {
                    if runs[idx].1 == c1 {
                        runs[idx].3 = r;
                        next.insert(c0, idx);
                        continue;
                    }
                }
                runs.push((c0, c1, r, r));
                next.insert(c0, runs.len() - 1);
            }
            open = next;
        }
        if max_c < 0 {
            self.changed_rects = Some(Vec::new());
            return None;
        }
        self.last = Some(grid.to_vec());
        let cw = width as f64 / Self::COLS as f64;
        let rh = height as f64 / Self::ROWS as f64;
        let to_rect = |c0: usize, c1: usize, r0: usize, r1: usize| -> [i32; 4] {
            let x = (c0 as f64 * cw) as i32;
            let y = (r0 as f64 * rh) as i32;
            [x, y, ((c1 + 1) as f64 * cw) as i32 - x, ((r1 + 1) as f64 * rh) as i32 - y]
        };
        self.changed_rects = if runs.len() > Self::MAX_RECTS {
            None
        } else {
            Some(runs.into_iter().map(|(c0, c1, r0, r1)| to_rect(c0, c1, r0, r1)).collect())
        };
        Some(to_rect(min_c, max_c as usize, min_r, max_r as usize))
    }

    pub fn reset(&mut self) {
        self.last = None;
        self.low.clear();
        self.high.clear();
        self.changed_rects = None;
    }
}

/// Computes target pixel dimensions bounded by `max_edge` while preserving aspect ratio (Freefall `Mapping.frameSize`).
#[cfg(any(target_os = "macos", test))]
pub fn capped_dimensions(width_pt: f64, height_pt: f64, max_edge: u32) -> (u32, u32) {
    let w = width_pt.max(1.0);
    let h = height_pt.max(1.0);
    let max_dim = w.max(h);
    let scale = if max_dim > max_edge as f64 { max_edge as f64 / max_dim } else { 1.0 };
    (((w * scale).round() as u32).max(1), ((h * scale).round() as u32).max(1))
}

/// One-shot callback handoff slot that drops late owning results immediately if the waiter already timed out.
#[cfg(any(target_os = "macos", test))]
struct WaitSlot<T> {
    state: std::sync::Mutex<WaitState<T>>,
    cv: std::sync::Condvar,
}

#[cfg(any(target_os = "macos", test))]
struct WaitState<T> {
    value: Option<Result<T, String>>,
    abandoned: bool,
}

#[cfg(any(target_os = "macos", test))]
impl<T> WaitSlot<T> {
    fn new() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self {
            state: std::sync::Mutex::new(WaitState { value: None, abandoned: false }),
            cv: std::sync::Condvar::new(),
        })
    }

    fn deliver(&self, res: Result<T, String>) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if st.abandoned {
            // Waiter already timed out: drop `res` (and any retained OS guard inside it) immediately.
            drop(res);
            return;
        }
        st.value = Some(res);
        self.cv.notify_all();
    }

    fn wait_until(&self, deadline: std::time::Instant, timeout_msg: &str) -> Result<T, String> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        while st.value.is_none() {
            let Some(rem) = deadline.checked_duration_since(std::time::Instant::now()) else {
                st.abandoned = true;
                return Err(timeout_msg.into());
            };
            let (guard, timed_out) = self.cv.wait_timeout(st, rem).unwrap_or_else(|e| e.into_inner());
            st = guard;
            if timed_out.timed_out() && st.value.is_none() {
                st.abandoned = true;
                return Err(timeout_msg.into());
            }
        }
        st.value.take().unwrap()
    }
}

#[cfg(target_os = "macos")]
pub mod macos {
    use std::ffi::c_void;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use core_foundation::base::TCFType;
    use core_foundation::data::{CFData, CFDataRef};
    use block2::RcBlock;
    use objc2::encode::{Encode, Encoding, RefEncode};
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};

    use super::{capped_dimensions, RgbaFrame, WaitSlot};

    /// Maximum pixel edge for a captured window picture (matching Freefall's `CaptureOptions.maxEdge`).
    const MAX_EDGE: u32 = 1280;
    const CAPTURE_TIMEOUT: Duration = Duration::from_secs(3);

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    pub(crate) struct ScPoint {
        pub(crate) x: f64,
        pub(crate) y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    pub(crate) struct ScSize {
        pub(crate) width: f64,
        pub(crate) height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Debug)]
    pub(crate) struct ScRect {
        pub(crate) origin: ScPoint,
        pub(crate) size: ScSize,
    }

    unsafe impl Encode for ScPoint {
        const ENCODING: Encoding = Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl RefEncode for ScPoint {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Self::ENCODING);
    }
    unsafe impl Encode for ScSize {
        const ENCODING: Encoding = Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl RefEncode for ScSize {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Self::ENCODING);
    }
    unsafe impl Encode for ScRect {
        const ENCODING: Encoding = Encoding::Struct("CGRect", &[ScPoint::ENCODING, ScSize::ENCODING]);
    }
    unsafe impl RefEncode for ScRect {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Self::ENCODING);
    }

    /// Opaque marker whose `RefEncode` matches macOS's `CGImageRef` (`^{CGImage=}`) for `objc2::msg_send!` checks.
    #[repr(C)]
    pub(crate) struct CGImageOpaque {
        _private: [u8; 0],
    }
    unsafe impl RefEncode for CGImageOpaque {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("CGImage", &[]));
    }

    pub(crate) type CGImageRef = *const CGImageOpaque;
    type CGColorSpaceRef = *const c_void;
    type CGContextRef = *const c_void;
    type CGDataProviderRef = *const c_void;

    #[link(name = "ScreenCaptureKit", kind = "framework")]
    extern "C" {}

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGImageRetain(image: CGImageRef) -> CGImageRef;
        fn CGImageRelease(image: CGImageRef);
        fn CGImageGetWidth(image: CGImageRef) -> usize;
        fn CGImageGetHeight(image: CGImageRef) -> usize;
        fn CGColorSpaceCreateDeviceRGB() -> CGColorSpaceRef;
        fn CGColorSpaceRelease(space: CGColorSpaceRef);
        fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
        ) -> CGContextRef;
        fn CGContextDrawImage(ctx: CGContextRef, rect: ScRect, image: CGImageRef);
        fn CGContextRelease(ctx: CGContextRef);
        fn CGDataProviderCreateWithCFData(data: CFDataRef) -> CGDataProviderRef;
        fn CGDataProviderRelease(provider: CGDataProviderRef);
        fn CGImageCreate(
            width: usize,
            height: usize,
            bits_per_component: usize,
            bits_per_pixel: usize,
            bytes_per_row: usize,
            space: CGColorSpaceRef,
            bitmap_info: u32,
            provider: CGDataProviderRef,
            decode: *const f64,
            should_interpolate: bool,
            intent: i32,
        ) -> CGImageRef;
    }

    /// `kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big` (big-endian RGBA8 byte order: `4 << 12`).
    pub(crate) const RGBA8_BITMAP_INFO: u32 = 1 | (4 << 12);

    /// Owning RAII wrapper for a retained Objective-C object crossing a ScreenCaptureKit completion handler.
    struct RetainedObj(*mut AnyObject);
    // SAFETY: Objective-C retain/release is thread-safe and ownership is transferred uniquely through `WaitSlot`.
    unsafe impl Send for RetainedObj {}
    impl Drop for RetainedObj {
        fn drop(&mut self) {
            if !self.0.is_null() {
                let _: () = unsafe { msg_send![self.0, release] };
            }
        }
    }

    /// Owning RAII wrapper for a retained `CGImageRef` crossing a ScreenCaptureKit completion handler.
    struct RetainedCgImage(CGImageRef);
    // SAFETY: `CGImageRef` is immutable and ref-counted thread-safely via `CGImageRetain`/`CGImageRelease`.
    unsafe impl Send for RetainedCgImage {}
    impl Drop for RetainedCgImage {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CGImageRelease(self.0) };
            }
        }
    }

    /// Captures one window (`window_id`) through ScreenCaptureKit within the default timeout.
    pub fn capture_window_rgba(window_id: u32, crop_global: Option<[f64; 4]>) -> Result<RgbaFrame, String> {
        capture_window_rgba_within(window_id, crop_global, CAPTURE_TIMEOUT)
    }

    /// Captures one window (`window_id`) through ScreenCaptureKit (`SCShareableContent` +
    /// `SCContentFilter(desktopIndependentWindow:)` + `SCScreenshotManager`), optionally cropped to `crop_global`
    /// (global Quartz points), sharing one total `budget` deadline across both async callbacks. Strictly refuses to
    /// call ScreenCaptureKit unless `CGPreflightScreenCaptureAccess()` already returned true.
    pub fn capture_window_rgba_within(window_id: u32, crop_global: Option<[f64; 4]>, budget: Duration) -> Result<RgbaFrame, String> {
        if !crate::computer::mac::screen_granted() {
            return Err("macOS has not given Manut AI Screen capture.".into());
        }
        let deadline = Instant::now() + budget.min(CAPTURE_TIMEOUT);
        let sc_content_cls = AnyClass::get(c"SCShareableContent").ok_or("ScreenCaptureKit is unavailable on this macOS.")?;
        let sc_filter_cls = AnyClass::get(c"SCContentFilter").ok_or("SCContentFilter is unavailable on this macOS.")?;
        let sc_cfg_cls = AnyClass::get(c"SCStreamConfiguration").ok_or("SCStreamConfiguration is unavailable on this macOS.")?;
        let sc_shot_cls = AnyClass::get(c"SCScreenshotManager").ok_or("SCScreenshotManager is unavailable on this macOS.")?;

        // Step 1: Fetch shareable windows and find the exact single SCWindow matching `window_id`.
        let content_slot: Arc<WaitSlot<RetainedObj>> = WaitSlot::new();
        let content_cb_slot = Arc::clone(&content_slot);
        let content_block: RcBlock<dyn Fn(*mut AnyObject, *mut AnyObject)> = RcBlock::new(move |content: *mut AnyObject, err: *mut AnyObject| {
            let res = if !err.is_null() || content.is_null() {
                Err("ScreenCaptureKit could not list windows.".into())
            } else {
                // Retain the shareable content object inside an owning guard so late timeouts still release it.
                let retained: *mut AnyObject = unsafe { msg_send![content, retain] };
                Ok(RetainedObj(retained))
            };
            content_cb_slot.deliver(res);
        });
        unsafe {
            let _: () = msg_send![
                sc_content_cls,
                getShareableContentExcludingDesktopWindows: Bool::YES,
                onScreenWindowsOnly: Bool::NO,
                completionHandler: &*content_block
            ];
        }
        let content_guard = content_slot.wait_until(deadline, "ScreenCaptureKit timed out listing windows.")?;
        let content_ptr = content_guard.0;

        // Locate the single target SCWindow by its CGWindowID.
        let (target_win, win_rect): (*mut AnyObject, ScRect) = unsafe {
            let windows: *mut AnyObject = msg_send![content_ptr, windows];
            if windows.is_null() {
                return Err("ScreenCaptureKit returned no windows.".into());
            }
            let count: usize = msg_send![windows, count];
            let mut found: Option<(*mut AnyObject, ScRect)> = None;
            for i in 0..count {
                let w: *mut AnyObject = msg_send![windows, objectAtIndex: i];
                if w.is_null() {
                    continue;
                }
                let wid: u32 = msg_send![w, windowID];
                if wid == window_id {
                    let frame: ScRect = msg_send![w, frame];
                    found = Some((w, frame));
                    break;
                }
            }
            found.ok_or_else(|| "that window is not available to ScreenCaptureKit".to_string())?
        };
        if win_rect.size.width <= 0.0 || win_rect.size.height <= 0.0 {
            return Err("the window has an empty frame".into());
        }

        // Step 2: Build a desktop-independent single-window filter and stream configuration.
        let filter_ptr: *mut AnyObject = unsafe {
            let alloc: *mut AnyObject = msg_send![sc_filter_cls, alloc];
            msg_send![alloc, initWithDesktopIndependentWindow: target_win]
        };
        if filter_ptr.is_null() {
            return Err("ScreenCaptureKit could not make a window filter.".into());
        }
        let _filter_guard = RetainedObj(filter_ptr);

        let cfg_ptr: *mut AnyObject = unsafe {
            let alloc: *mut AnyObject = msg_send![sc_cfg_cls, alloc];
            msg_send![alloc, init]
        };
        if cfg_ptr.is_null() {
            return Err("ScreenCaptureKit could not make a stream configuration.".into());
        }
        let _cfg_guard = RetainedObj(cfg_ptr);

        let (region, target_w, target_h) = if let Some([cx, cy, cw, ch]) = crop_global {
            let rx0 = cx.max(win_rect.origin.x);
            let ry0 = cy.max(win_rect.origin.y);
            let rx1 = (cx + cw).min(win_rect.origin.x + win_rect.size.width);
            let ry1 = (cy + ch).min(win_rect.origin.y + win_rect.size.height);
            if rx1 <= rx0 || ry1 <= ry0 {
                return Err("requested crop lies outside the window".into());
            }
            let local_rect = ScRect {
                origin: ScPoint { x: rx0 - win_rect.origin.x, y: ry0 - win_rect.origin.y },
                size: ScSize { width: rx1 - rx0, height: ry1 - ry0 },
            };
            unsafe {
                let _: () = msg_send![cfg_ptr, setSourceRect: local_rect];
            }
            let (tw, th) = capped_dimensions(rx1 - rx0, ry1 - ry0, MAX_EDGE);
            ([rx0, ry0, rx1 - rx0, ry1 - ry0], tw, th)
        } else {
            let (tw, th) = capped_dimensions(win_rect.size.width, win_rect.size.height, MAX_EDGE);
            ([win_rect.origin.x, win_rect.origin.y, win_rect.size.width, win_rect.size.height], tw, th)
        };

        unsafe {
            let _: () = msg_send![cfg_ptr, setWidth: target_w as usize];
            let _: () = msg_send![cfg_ptr, setHeight: target_h as usize];
            let _: () = msg_send![cfg_ptr, setShowsCursor: Bool::NO];
            let _: () = msg_send![cfg_ptr, setScalesToFit: Bool::YES];
            let _: () = msg_send![cfg_ptr, setIgnoreShadowsSingleWindow: Bool::YES];
            let _: () = msg_send![cfg_ptr, setShouldBeOpaque: Bool::YES];
        }

        // Step 3: Capture a single CGImage via SCScreenshotManager within the remaining deadline.
        let img_slot: Arc<WaitSlot<RetainedCgImage>> = WaitSlot::new();
        let img_cb_slot = Arc::clone(&img_slot);
        let shot_block: RcBlock<dyn Fn(CGImageRef, *mut AnyObject)> = RcBlock::new(move |img: CGImageRef, err: *mut AnyObject| {
            let res = if !err.is_null() || img.is_null() {
                Err("ScreenCaptureKit gave no picture of the window.".into())
            } else {
                let retained = unsafe { CGImageRetain(img) };
                Ok(RetainedCgImage(retained))
            };
            img_cb_slot.deliver(res);
        });
        unsafe {
            let _: () = msg_send![
                sc_shot_cls,
                captureImageWithFilter: filter_ptr,
                configuration: cfg_ptr,
                completionHandler: &*shot_block
            ];
        }
        let cg_guard = img_slot.wait_until(deadline, "ScreenCaptureKit timed out capturing the window.")?;
        cgimage_to_rgba(cg_guard.0, region)
    }

    pub(crate) fn cgimage_to_rgba(img: CGImageRef, region: [f64; 4]) -> Result<RgbaFrame, String> {
        let w = unsafe { CGImageGetWidth(img) };
        let h = unsafe { CGImageGetHeight(img) };
        if w == 0 || h == 0 || w > 8192 || h > 8192 {
            return Err("captured picture had invalid dimensions".into());
        }
        let stride = w * 4;
        let mut pixels = vec![0u8; stride * h];
        let space = unsafe { CGColorSpaceCreateDeviceRGB() };
        if space.is_null() {
            return Err("could not allocate RGB color space".into());
        }
        let ctx = unsafe { CGBitmapContextCreate(pixels.as_mut_ptr() as *mut c_void, w, h, 8, stride, space, RGBA8_BITMAP_INFO) };
        unsafe { CGColorSpaceRelease(space) };
        if ctx.is_null() {
            return Err("could not create bitmap context for picture".into());
        }
        let draw_rect = ScRect {
            origin: ScPoint { x: 0.0, y: 0.0 },
            size: ScSize { width: w as f64, height: h as f64 },
        };
        unsafe {
            CGContextDrawImage(ctx, draw_rect, img);
            CGContextRelease(ctx);
        }
        Ok(RgbaFrame { width: w as u32, height: h as u32, region, pixels })
    }

    /// Runs `f` with a live `CGImageRef` backed by an owning ref-counted `CFData` buffer of `frame`'s big-endian
    /// RGBA8 pixels, guarded by [`RetainedCgImage`] so `CGImageRelease` runs even on unwind and CoreGraphics/Vision
    /// can safely retain the image past `f` without use-after-free.
    pub(crate) fn with_rgba_cgimage<R>(frame: &RgbaFrame, f: impl FnOnce(CGImageRef) -> R) -> Result<R, String> {
        if !frame.valid() {
            return Err("invalid RGBA frame".into());
        }
        let w = frame.width as usize;
        let h = frame.height as usize;
        let stride = w * 4;
        let space = unsafe { CGColorSpaceCreateDeviceRGB() };
        if space.is_null() {
            return Err("could not allocate RGB color space".into());
        }
        let cf_data = CFData::from_buffer(&frame.pixels);
        let provider = unsafe { CGDataProviderCreateWithCFData(cf_data.as_concrete_TypeRef()) };
        if provider.is_null() {
            unsafe { CGColorSpaceRelease(space) };
            return Err("could not wrap RGBA pixels".into());
        }
        let image = unsafe { CGImageCreate(w, h, 8, 32, stride, space, RGBA8_BITMAP_INFO, provider, std::ptr::null(), false, 0) };
        unsafe {
            CGDataProviderRelease(provider);
            CGColorSpaceRelease(space);
        }
        if image.is_null() {
            return Err("could not build CGImage from pixels".into());
        }
        let guard = RetainedCgImage(image);
        Ok(f(guard.0))
    }

    /// Releases a `CGImageRef` created by CoreGraphics / CoreImage (shared by `capture.rs` and `vision.rs` test helpers).
    #[cfg(test)]
    pub(crate) unsafe fn release_cgimage(image: CGImageRef) {
        if !image.is_null() {
            CGImageRelease(image);
        }
    }

    /// Encodes a (masked) [`RgbaFrame`] into a compressed PNG using macOS ImageIO.
    pub fn rgba_to_png_macos(frame: &RgbaFrame) -> Result<Vec<u8>, String> {
        // SAFETY: `with_rgba_cgimage` keeps `image` and `frame.pixels` alive until `encode_cgimage_png` returns.
        with_rgba_cgimage(frame, |image| unsafe { crate::preview_view::encode_cgimage_png(image as *const c_void) })?
            .map_err(|_| "the picture could not be made".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_imageio_encodes_rgba_frame_without_a_window() {
        use core_foundation::base::TCFType;
        use core_foundation::data::{CFData, CFDataRef};
        use std::ffi::c_void;

        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGDataProviderCreateWithData(info: *mut c_void, data: *const c_void, size: usize, release: *const c_void) -> *const c_void;
            fn CGDataProviderRelease(provider: *const c_void);
            fn CGImageCreateWithPNGDataProvider(source: *const c_void, decode: *const f64, should_interpolate: bool, intent: i32) -> *const c_void;
            fn CGImageGetDataProvider(image: *const c_void) -> *const c_void;
            fn CGDataProviderCopyData(provider: *const c_void) -> CFDataRef;
            fn CGImageRelease(image: *const c_void);
        }

        // Two distinct asymmetric RGBA pixels including exact MASK_RGBA `[24, 24, 28, 255]`.
        let mut frame = RgbaFrame::new_solid(2, 1, [0.0, 0.0, 2.0, 1.0], [24, 24, 28, 255]);
        frame.pixels[4..8].copy_from_slice(&[10, 90, 200, 255]);
        let png = macos::rgba_to_png_macos(&frame).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));

        // Decode the PNG directly through libpng/CoreGraphics (independent of RGBA8_BITMAP_INFO) to verify byte order.
        unsafe {
            let prov = CGDataProviderCreateWithData(std::ptr::null_mut(), png.as_ptr() as *const c_void, png.len(), std::ptr::null());
            assert!(!prov.is_null());
            let img = CGImageCreateWithPNGDataProvider(prov, std::ptr::null(), false, 0);
            CGDataProviderRelease(prov);
            assert!(!img.is_null());
            let decoded_ref = CGDataProviderCopyData(CGImageGetDataProvider(img));
            CGImageRelease(img);
            assert!(!decoded_ref.is_null());
            let decoded = CFData::wrap_under_create_rule(decoded_ref);
            assert_eq!(decoded.bytes(), &[24, 24, 28, 255, 10, 90, 200, 255]);
        }
    }

    #[test]
    fn wait_slot_drops_late_result_after_timeout() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use std::time::{Duration, Instant};

        struct Counted(Arc<AtomicUsize>);
        impl Drop for Counted {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }

        let drops = Arc::new(AtomicUsize::new(0));
        let slot: Arc<WaitSlot<Counted>> = WaitSlot::new();
        let err = slot.wait_until(Instant::now() - Duration::from_millis(1), "timed out");
        assert!(err.is_err());
        // Late callback delivers an owning guard after timeout; it must be dropped immediately, never leaked.
        slot.deliver(Ok(Counted(Arc::clone(&drops))));
        assert_eq!(drops.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn png_encode_and_decode_round_trips_exact_rgba_pixels() {
        let mut frame = RgbaFrame::new_solid(16, 12, [100.0, 80.0, 160.0, 120.0], [20, 40, 60, 255]);
        // Paint a distinct pixel at (5, 7).
        let idx = (7 * 16 + 5) * 4;
        frame.pixels[idx..idx + 4].copy_from_slice(&[250, 10, 90, 255]);
        let png = encode_rgba_png(&frame).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        let (w, h, decoded) = decode_stored_png_rgba(&png).unwrap();
        assert_eq!((w, h), (16, 12));
        assert_eq!(decoded, frame.pixels);
    }

    #[test]
    fn frame_gate_detects_local_change_and_ignores_identical_frames() {
        let mut gate = FrameGate::default();
        let a = RgbaFrame::new_solid(256, 160, [0.0, 0.0, 256.0, 160.0], [240, 240, 240, 255]);
        let g1 = FrameGate::grid_rgba(&a.pixels, 256, 160);
        // First frame reports the whole window.
        assert_eq!(gate.feed(&g1, 256, 160), Some([0, 0, 256, 160]));
        // Identical second frame returns None.
        assert_eq!(gate.feed(&g1, 256, 160), None);
        // Change a small 20x20 patch at (100, 60).
        let mut b = a.clone();
        for y in 60..80 {
            for x in 100..120 {
                let idx = (y * 256 + x) * 4;
                b.pixels[idx..idx + 4].copy_from_slice(&[20, 20, 20, 255]);
            }
        }
        let g2 = FrameGate::grid_rgba(&b.pixels, 256, 160);
        let changed = gate.feed(&g2, 256, 160).expect("must report changed rect");
        assert!(changed[0] <= 100 && changed[0] + changed[2] >= 120, "{changed:?}");
        assert!(changed[1] <= 60 && changed[1] + changed[3] >= 80, "{changed:?}");
        assert!(gate.changed_rects().is_some_and(|r| !r.is_empty()));
    }

    #[test]
    fn draw_reticle_marks_the_target_pixel() {
        let mut frame = RgbaFrame::new_solid(80, 60, [100.0, 200.0, 80.0, 60.0], [255, 255, 255, 255]);
        draw_reticle(&mut frame, 140.0, 230.0);
        let idx = (30 * 80 + 40) * 4;
        assert_eq!(&frame.pixels[idx..idx + 4], &[220, 38, 38, 255]);
    }

    #[test]
    fn capped_dimensions_preserves_aspect_ratio_within_max_edge() {
        assert_eq!(capped_dimensions(600.0, 400.0, 1280), (600, 400));
        assert_eq!(capped_dimensions(2560.0, 1280.0, 1280), (1280, 640));
        assert_eq!(capped_dimensions(800.0, 1600.0, 1280), (640, 1280));
    }

    /// Copied capture/FrameGate code opens no network connection and strictly guards ScreenCaptureKit behind
    /// `screen_granted()` (`CGPreflightScreenCaptureAccess`).
    #[test]
    fn copied_code_opens_no_network_connection_and_gates_sck() {
        let src = include_str!("capture.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl", "CGWindowListCreateImage"] {
            assert!(!code.contains(banned), "unexpected token {banned} in capture.rs");
        }
        let sck_pos = code.find("SCShareableContent").unwrap();
        let preflight_pos = code.find("screen_granted()").unwrap();
        assert!(preflight_pos < sck_pos, "ScreenCaptureKit must be strictly gated behind screen_granted()");
    }
}
