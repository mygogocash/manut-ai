//! WKWebView's own content, never the screen. Selectors come from the locked objc2-web-kit 0.3.2 WKWebView.rs
//! and objc2-app-kit 0.3.2 NSImage.rs; ImageIO signatures and option keys come from this Mac's SDK headers.

use super::Raster;
use block2::RcBlock;
use core_foundation::base::{CFRelease, CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::data::{CFData, CFDataRef};
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_app_kit::NSImage;
use objc2_foundation::{NSData, NSError};
use objc2_web_kit::WKWebView;
use std::ffi::c_void;
use std::ptr;
use std::sync::mpsc::Sender;

const MAX_SOURCE_BYTES: usize = 64 * 1024 * 1024;
const MAX_SOURCE_PIXELS: u64 = 64 * 1024 * 1024;
/// The most points either side of a source picture may measure: the preview window itself is at most 2048 by 1536.
const MAX_SOURCE_POINTS: f64 = 8192.0;

/// Whether a source picture is small enough to build any bytes from. `points` is the image's own size and `reps` the pixel
/// size each of its representations gives, a side of 0 being one a resolution-independent drawing leaves open, which is then
/// counted at one pixel to a point. What counts is the most the image can ask for: its largest representation, since the
/// TIFF an image makes writes out every pixel (item 108l). Anything that gives no usable size is refused, never allowed.
fn source_size_ok(points: (f64, f64), reps: &[(i64, i64)]) -> Result<(), String> {
    let (width, height) = points;
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 || width > MAX_SOURCE_POINTS || height > MAX_SOURCE_POINTS {
        return Err("picture_too_large".into());
    }
    let drawn = (width.ceil() as u64) * (height.ceil() as u64);
    let most = reps.iter().map(|&(w, h)| if w > 0 && h > 0 { (w as u64).saturating_mul(h as u64) } else { drawn }).fold(drawn, u64::max);
    if most > MAX_SOURCE_PIXELS { Err("picture_too_large".into()) } else { Ok(()) }
}

/// What the size checks need of the TIFF an image makes: how big it is, before any of it is copied out.
trait Tiff {
    fn len(&self) -> usize;
    fn copy(&self) -> Vec<u8>;
}
impl Tiff for Retained<NSData> {
    fn len(&self) -> usize { NSData::len(self) }
    fn copy(&self) -> Vec<u8> { self.to_vec() }
}

/// The bytes of a picture's TIFF, made only for a picture whose size has passed `source_size_ok`: `build` is the call that
/// writes every pixel out, and it is never made for a picture over the caps, so a huge one costs no memory at all. The
/// bytes are refused over the byte cap before they are copied, as before.
fn source_bytes<T: Tiff>(points: (f64, f64), reps: &[(i64, i64)], build: impl FnOnce() -> Option<T>) -> Result<Vec<u8>, String> {
    source_size_ok(points, reps)?;
    let tiff = build().ok_or("no_picture".to_string())?;
    if tiff.len() > MAX_SOURCE_BYTES { return Err("picture_too_large".into()); }
    Ok(tiff.copy())
}

/// The pixel size of each bitmap an image holds, which a point size alone does not give (a 2x picture is twice as many
/// pixels across as points).
fn representation_pixels(image: &NSImage) -> Vec<(i64, i64)> {
    image.representations().iter().map(|rep| (rep.pixelsWide() as i64, rep.pixelsHigh() as i64)).collect()
}

/// Tauri calls this on the main thread with its webview alive. WebKit retains the completion block until it answers.
/// The callback copies only this image's TIFF bytes; no AppKit object crosses to the worker that encodes the PNG.
pub(super) unsafe fn snapshot(raw: *mut c_void, tx: Sender<Result<Vec<u8>, String>>) {
    let view: &WKWebView = unsafe { &*raw.cast() };
    let done: RcBlock<dyn Fn(*mut NSImage, *mut NSError)> = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        let result = (|| {
            if !error.is_null() || image.is_null() { return Err("no_picture".into()); }
            // The callback owns neither pointer. The retained TIFF representation is released before it returns.
            let image = unsafe { &*image };
            let size = image.size();
            source_bytes((size.width, size.height), &representation_pixels(image), || image.TIFFRepresentation())
        })();
        // A timed-out or closed view has no receiver. The late image is dropped rather than kept or written.
        let _ = tx.send(result);
    });
    // The typed wrapper is gated on WKSnapshotConfiguration, but the locked source declares this exact selector and
    // a nullable configuration. Passing nil uses WebKit's default snapshot of this webview, without a new feature.
    // SAFETY: The receiver is this live WKWebView on the main thread; the block's pointer types match the binding.
    let _: () = unsafe { objc2::msg_send![view, takeSnapshotWithConfiguration: ptr::null::<AnyObject>(), completionHandler: &*done] };
}

#[link(name = "ImageIO", kind = "framework")]
extern "C" {
    fn CGImageSourceCreateWithData(data: CFDataRef, options: CFDictionaryRef) -> *const c_void;
    fn CGImageSourceCopyPropertiesAtIndex(source: *const c_void, index: usize, options: CFDictionaryRef) -> CFDictionaryRef;
    fn CGImageSourceCreateThumbnailAtIndex(source: *const c_void, index: usize, options: CFDictionaryRef) -> *const c_void;
    fn CGImageDestinationCreateWithData(data: *mut c_void, kind: CFStringRef, count: usize, options: CFDictionaryRef) -> *const c_void;
    fn CGImageDestinationAddImage(dest: *const c_void, image: *const c_void, properties: CFDictionaryRef);
    fn CGImageDestinationFinalize(dest: *const c_void) -> bool;
    static kCGImageSourceCreateThumbnailFromImageAlways: CFStringRef;
    static kCGImageSourceThumbnailMaxPixelSize: CFStringRef;
    static kCGImageSourceCreateThumbnailWithTransform: CFStringRef;
    static kCGImagePropertyPixelWidth: CFStringRef;
    static kCGImagePropertyPixelHeight: CFStringRef;
}
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGImageGetWidth(image: *const c_void) -> usize;
    fn CGImageGetHeight(image: *const c_void) -> usize;
}
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFDataCreateMutable(allocator: *const c_void, capacity: isize) -> *mut c_void;
}

/// Every Create/Copy result is released on every error path as well as on success.
struct Owned(*const c_void);
impl Owned {
    fn new(value: *const c_void) -> Result<Self, String> {
        if value.is_null() { Err("no_picture".into()) } else { Ok(Self(value)) }
    }
}
impl Drop for Owned { fn drop(&mut self) { unsafe { CFRelease(self.0); } } }

/// Decodes only the preview's TIFF representation or a PNG previously made here. The bounded thumbnail keeps its
/// aspect ratio and is then encoded as PNG through the same ImageIO encoder used by computer/mac.rs, without its
/// capture path. This runs on a worker, with no AppKit object or webview access.
pub(super) fn encode(bytes: &[u8], max_side: u32) -> Result<Raster, String> {
    if bytes.len() > MAX_SOURCE_BYTES || max_side == 0 || max_side > 4096 { return Err("picture_too_large".into()); }
    if !(bytes.starts_with(b"\x89PNG\r\n\x1a\n") || bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*")) {
        return Err("bad_picture".into());
    }
    let data = CFData::from_buffer(bytes);
    // SAFETY: All pointers are live Core Foundation values with their ownership held in this scope. ImageIO reads the
    // source's own metadata before allocating its bounded thumbnail, and all create/copy results follow the create rule.
    unsafe {
        let source = Owned::new(CGImageSourceCreateWithData(data.as_concrete_TypeRef(), ptr::null()))?;
        let properties = CGImageSourceCopyPropertiesAtIndex(source.0, 0, ptr::null());
        if properties.is_null() { return Err("bad_picture".into()); }
        let properties: CFDictionary<CFString, CFType> = CFDictionary::wrap_under_create_rule(properties);
        let dimension = |key| properties.find(CFString::wrap_under_get_rule(key)).and_then(|v| v.downcast::<CFNumber>()).and_then(|v| v.to_i64());
        let (width, height) = match (dimension(kCGImagePropertyPixelWidth), dimension(kCGImagePropertyPixelHeight)) {
            (Some(w), Some(h)) if w > 0 && h > 0 && w <= 16384 && h <= 16384 && (w as u64) * (h as u64) <= MAX_SOURCE_PIXELS => (w, h),
            _ => return Err("picture_too_large".into()),
        };
        let limit = max_side.min(width.max(height) as u32);
        let options = CFDictionary::from_CFType_pairs(&[
            (CFString::wrap_under_get_rule(kCGImageSourceCreateThumbnailFromImageAlways), CFBoolean::true_value().as_CFType()),
            (CFString::wrap_under_get_rule(kCGImageSourceCreateThumbnailWithTransform), CFBoolean::true_value().as_CFType()),
            (CFString::wrap_under_get_rule(kCGImageSourceThumbnailMaxPixelSize), CFNumber::from(limit as i32).as_CFType()),
        ]);
        let image = Owned::new(CGImageSourceCreateThumbnailAtIndex(source.0, 0, options.as_concrete_TypeRef()))?;
        let (width, height) = (CGImageGetWidth(image.0), CGImageGetHeight(image.0));
        if width == 0 || height == 0 || width > limit as usize || height > limit as usize { return Err("bad_picture".into()); }
        let bytes = encode_cgimage_png(image.0)?;
        Ok(Raster { mime: "image/png", bytes, width: width as u32, height: height as u32 })
    }
}

/// Encodes a live `CGImageRef` as PNG bytes through this module's single ImageIO extern declaration.
pub(super) unsafe fn encode_cgimage_png(image: *const c_void) -> Result<Vec<u8>, String> {
    let output = CFDataCreateMutable(ptr::null(), 0);
    if output.is_null() { return Err("no_picture".into()); }
    let output = CFData::wrap_under_create_rule(output as CFDataRef);
    let kind = CFString::new("public.png");
    let dest = Owned::new(CGImageDestinationCreateWithData(output.as_concrete_TypeRef() as *mut c_void, kind.as_concrete_TypeRef(), 1, ptr::null()))?;
    CGImageDestinationAddImage(dest.0, image, ptr::null());
    if !CGImageDestinationFinalize(dest.0) { return Err("no_picture".into()); }
    Ok(output.bytes().to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        // A hand-built 64 by 32 RGBA PNG, compressed with zlib. It contains no page or screen data.
        data_encoding::BASE64.decode(b"iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAXElEQVR4nO3QMREAIBDAsBeAMlThHGRkoEP2Xmftc382OkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAO0BL3So06mz1ogAAAAASUVORK5CYII=").unwrap()
    }

    #[test]
    fn imageio_encodes_and_scales_real_pixels_without_a_window() {
        let bytes = fixture();
        let original = encode(&bytes, 4096).unwrap();
        assert_eq!((original.width, original.height), (64, 32));
        assert!(original.bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(original.mime, "image/png");
        let scaled = encode(&original.bytes, 16).unwrap();
        assert_eq!((scaled.width, scaled.height), (16, 8));
        assert!(scaled.bytes.len() <= super::super::MAX_BYTES);
    }
    #[test]
    fn the_manifest_names_the_appkit_features_this_file_uses_rather_than_lean_on_taos() {
        // tao, tauri and muda turn `NSImage` on, so a build passes whether or not the manifest names it: only this can say it does.
        let manifest = include_str!("../../Cargo.toml");
        let line = manifest.lines().find(|l| l.starts_with("objc2-app-kit")).expect("the dependency is declared");
        for feature in ["\"NSImage\"", "\"NSImageRep\""] { assert!(line.contains(feature), "{feature} in {line}"); }
    }
    #[test]
    fn a_source_picture_is_sized_by_its_largest_bitmap_before_anything_is_built() {
        let ok = |points: (f64, f64), reps: &[(i64, i64)]| source_size_ok(points, reps).is_ok();
        // The window's own size at one pixel to a point and at two, and a picture that names no bitmap, which is its point size.
        assert!(ok((1100.0, 760.0), &[(1100, 760)]) && ok((1100.0, 760.0), &[(2200, 1520)]) && ok((1100.0, 760.0), &[]));
        // The case this is for: points that pass the point caps whose bitmap has four times the pixels the cap allows.
        assert!(!ok((8192.0, 8192.0), &[(16384, 16384)]) && !ok((4096.0, 4096.0), &[(16384, 16384)]));
        // The cap is the cap: exactly 64 Mi pixels passes and one more row does not, however the sides are shared.
        assert!(ok((4096.0, 4096.0), &[(8192, 8192)]) && ok((4096.0, 4096.0), &[(16384, 4096)]));
        assert!(!ok((4096.0, 4096.0), &[(8192, 8193)]) && !ok((4096.0, 4096.0), &[(16384, 4097)]));
        // The largest bitmap counts, however many there are, and the sum is never taken to wrap.
        assert!(!ok((100.0, 100.0), &[(100, 100), (9000, 9000), (10, 10)]));
        assert!(!ok((100.0, 100.0), &[(i64::MAX, i64::MAX)]));
        // A side a drawing leaves open (0, or less) counts at one pixel to a point, which the point caps already bound.
        assert!(ok((2000.0, 1000.0), &[(0, 0), (0, 500), (-3, 7)]) && ok((8192.0, 8192.0), &[(0, 0)]));
        // A point size that says nothing usable is refused, and so is one over the point caps whatever the bitmaps say.
        for bad in [(0.0, 10.0), (10.0, 0.0), (-1.0, 10.0), (f64::NAN, 10.0), (10.0, f64::INFINITY), (8192.5, 10.0), (10.0, 8193.0)] {
            assert_eq!(source_size_ok(bad, &[(1, 1)]).err().as_deref(), Some("picture_too_large"), "{bad:?}");
        }
    }
    /// A TIFF a test makes: its size, and whether anything was copied out of it.
    struct Made<'a> { len: usize, copied: &'a std::cell::Cell<bool> }
    impl Tiff for Made<'_> {
        fn len(&self) -> usize { self.len }
        fn copy(&self) -> Vec<u8> { self.copied.set(true); vec![7; 4] }
    }
    #[test]
    fn the_tiff_of_a_picture_over_the_caps_is_never_built_and_one_over_the_byte_cap_is_never_copied() {
        let (built, copied) = (std::cell::Cell::new(0u32), std::cell::Cell::new(false));
        let tiff = |len: usize| { built.set(built.get() + 1); Some(Made { len, copied: &copied }) };
        // Over the pixel cap by its bitmap, or with no usable size: refused, and what writes every pixel out is never called.
        assert_eq!(source_bytes((8192.0, 8192.0), &[(16384, 16384)], || tiff(10)).err().as_deref(), Some("picture_too_large"));
        assert!(source_bytes((f64::NAN, 10.0), &[], || tiff(10)).is_err());
        assert_eq!(built.get(), 0);
        // Within the caps: built once and copied once.
        assert_eq!(source_bytes((64.0, 32.0), &[(64, 32)], || tiff(10)).unwrap(), vec![7; 4]);
        assert_eq!((built.get(), copied.get()), (1, true));
        // At the byte cap it passes; one over it is refused before anything is copied out.
        assert!(source_bytes((64.0, 32.0), &[(64, 32)], || tiff(MAX_SOURCE_BYTES)).is_ok());
        copied.set(false);
        assert_eq!(source_bytes((64.0, 32.0), &[(64, 32)], || tiff(MAX_SOURCE_BYTES + 1)).err().as_deref(), Some("picture_too_large"));
        assert!(!copied.get());
        // No TIFF at all is no picture, as before.
        assert_eq!(source_bytes((64.0, 32.0), &[(64, 32)], || None::<Made>).err().as_deref(), Some("no_picture"));
    }
    #[test]
    fn a_real_image_gives_its_bitmap_pixels_and_its_tiff_goes_through_the_gate_to_the_encoder() {
        use objc2::AllocAnyThread;
        // An NSImage made from the fixture's bytes, with no window: its point size and its bitmap's pixels are the same here.
        let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&fixture())).expect("the fixture decodes");
        let size = image.size();
        assert_eq!((size.width, size.height), (64.0, 32.0));
        let reps = representation_pixels(&image);
        assert_eq!(reps, [(64, 32)]);
        // What the callback does with it, and then what the worker does with what it hands over.
        let bytes = source_bytes((size.width, size.height), &reps, || image.TIFFRepresentation()).unwrap();
        assert!(bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*"));
        let raster = encode(&bytes, 4096).unwrap();
        assert_eq!((raster.width, raster.height), (64, 32));
    }
    #[test]
    fn imageio_refuses_svg_malformed_and_oversized_sources() {
        for bytes in [b"<svg onload='alert(1)'/>".as_slice(), b"\x89PNG\r\n\x1a\ninvalid".as_slice()] {
            assert!(encode(bytes, 4096).is_err());
        }
        assert_eq!(encode(&fixture(), 4097).err().as_deref(), Some("picture_too_large"));
        assert_eq!(encode(&vec![0; MAX_SOURCE_BYTES + 1], 4096).err().as_deref(), Some("picture_too_large"));
    }
}
