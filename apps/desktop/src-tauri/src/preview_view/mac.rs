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
use objc2::runtime::AnyObject;
use objc2_app_kit::NSImage;
use objc2_foundation::NSError;
use objc2_web_kit::WKWebView;
use std::ffi::c_void;
use std::ptr;
use std::sync::mpsc::Sender;

const MAX_SOURCE_BYTES: usize = 64 * 1024 * 1024;
const MAX_SOURCE_PIXELS: u64 = 64 * 1024 * 1024;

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
            if !size.width.is_finite() || !size.height.is_finite() || size.width <= 0.0 || size.height <= 0.0
                || size.width > 8192.0 || size.height > 8192.0 { return Err("picture_too_large".into()); }
            let data = image.TIFFRepresentation().ok_or("no_picture".to_string())?;
            if data.len() > MAX_SOURCE_BYTES { return Err("picture_too_large".into()); }
            Ok(data.to_vec())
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
        let output = CFDataCreateMutable(ptr::null(), 0);
        if output.is_null() { return Err("no_picture".into()); }
        let output = CFData::wrap_under_create_rule(output as CFDataRef);
        let kind = CFString::new("public.png");
        let dest = Owned::new(CGImageDestinationCreateWithData(output.as_concrete_TypeRef() as *mut c_void, kind.as_concrete_TypeRef(), 1, ptr::null()))?;
        CGImageDestinationAddImage(dest.0, image.0, ptr::null());
        if !CGImageDestinationFinalize(dest.0) { return Err("no_picture".into()); }
        Ok(Raster { mime: "image/png", bytes: output.bytes().to_vec(), width: width as u32, height: height as u32 })
    }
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
    fn imageio_refuses_svg_malformed_and_oversized_sources() {
        for bytes in [b"<svg onload='alert(1)'/>".as_slice(), b"\x89PNG\r\n\x1a\ninvalid".as_slice()] {
            assert!(encode(bytes, 4096).is_err());
        }
        assert_eq!(encode(&fixture(), 4097).err().as_deref(), Some("picture_too_large"));
        assert_eq!(encode(&vec![0; MAX_SOURCE_BYTES + 1], 4096).err().as_deref(), Some("picture_too_large"));
    }
}
