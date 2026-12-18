/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! C++ interface to the document-head scanner (see `scan`).
//!
//! The only unsafe code is here: turning the caller's buffer into a slice,
//! and calling back with hints that borrow from Rust-owned memory for the
//! duration of each call.  No memory crosses the boundary in either
//! direction, so neither side frees the other's allocations.

use std::ffi::c_void;

mod scan;

/// Bytes owned by the scanner, valid only during the callback.  `data` is
/// null when the attribute was absent, and never null otherwise, even when
/// `len` is 0.  Values are UTF-8 if the input was.
#[repr(C)]
pub struct DocumentHeadBytes {
    pub data: *const u8,
    pub len: usize,
}

#[repr(u8)]
pub enum DocumentHeadHintKind {
    /// `<link rel=stylesheet>`: render-blocking.
    Stylesheet,
    /// `<link rel=preload>`.
    Preload,
    /// A classic, parser-blocking `<script src>`.
    Script,
}

#[repr(C)]
pub struct DocumentHeadHint {
    pub kind: DocumentHeadHintKind,
    pub href: DocumentHeadBytes,
    /// The preload destination: "style" or "script", or the `as` attribute.
    pub as_type: DocumentHeadBytes,
    pub srcset: DocumentHeadBytes,
    pub cross_origin: DocumentHeadBytes,
    pub referrer_policy: DocumentHeadBytes,
    pub integrity: DocumentHeadBytes,
    pub fetch_priority: DocumentHeadBytes,
    /// The type attribute of a preload.
    pub preload_type: DocumentHeadBytes,
}

pub type DocumentHeadHintCallback =
    unsafe extern "C" fn(closure: *mut c_void, hint: *const DocumentHeadHint);

fn bytes(value: &[u8]) -> DocumentHeadBytes {
    // A slice's pointer is never null, even when it is empty; C++ doesn't read
    // through it then.
    DocumentHeadBytes {
        data: value.as_ptr(),
        len: value.len(),
    }
}

fn optional_bytes(value: &Option<std::borrow::Cow<[u8]>>) -> DocumentHeadBytes {
    match value {
        Some(v) => bytes(v),
        None => DocumentHeadBytes {
            data: std::ptr::null(),
            len: 0,
        },
    }
}

/// The slice of `len` bytes at `data`, or None if `len` can't be a slice's.
///
/// # Safety
///
/// `data` must be null with `len` 0, or point to `len` readable bytes that
/// stay valid and unchanged while the slice is used.
unsafe fn slice_from<'a>(data: *const u8, len: usize) -> Option<&'a [u8]> {
    if data.is_null() || len == 0 {
        Some(&[])
    } else if len > isize::MAX as usize {
        None
    } else {
        // SAFETY: the caller guarantees `len` readable bytes at `data`, and
        // the length fits a slice.
        Some(unsafe { std::slice::from_raw_parts(data, len) })
    }
}

/// Scans the head of the HTML document in `data[..len]` and calls `callback`
/// with `closure` once per hint found, in document order, for at most
/// `max_hints` hints.  Only the first 64 KiB are looked at.  `charset` is the
/// charset label the response gave, if `charset_len` isn't 0.  Returns false
/// if more of the document could still add hints.
///
/// # Safety
///
/// `data` and `charset` must each be null with a length of 0, or point to that
/// many readable bytes that stay valid and unchanged until this returns.
/// `callback` must be safe to call with `closure`, and must not keep the hint
/// or its bytes.
#[no_mangle]
pub unsafe extern "C" fn document_head_scan(
    data: *const u8,
    len: usize,
    charset: *const u8,
    charset_len: usize,
    max_hints: usize,
    callback: DocumentHeadHintCallback,
    closure: *mut c_void,
) -> bool {
    // SAFETY: as the caller guarantees.
    let (Some(input), Some(charset)) = (unsafe { slice_from(data, len) }, unsafe {
        slice_from(charset, charset_len)
    }) else {
        return true;
    };

    let mut hints = Vec::new();
    let transport_charset = (!charset.is_empty()).then_some(charset);
    let done = scan::scan_document(input, max_hints, transport_charset, &mut hints);
    for hint in &hints {
        let ffi = DocumentHeadHint {
            kind: match hint.kind {
                scan::HintKind::Stylesheet => DocumentHeadHintKind::Stylesheet,
                scan::HintKind::Preload => DocumentHeadHintKind::Preload,
                scan::HintKind::Script => DocumentHeadHintKind::Script,
            },
            href: bytes(&hint.href),
            as_type: bytes(&hint.as_type),
            srcset: optional_bytes(&hint.srcset),
            cross_origin: optional_bytes(&hint.cross_origin),
            referrer_policy: optional_bytes(&hint.referrer_policy),
            integrity: optional_bytes(&hint.integrity),
            fetch_priority: optional_bytes(&hint.fetch_priority),
            preload_type: optional_bytes(&hint.preload_type),
        };
        // SAFETY: the caller guarantees `callback` may be called with
        // `closure`.  `ffi` and the bytes it points to (in `hints` or
        // `input`) outlive the call.
        unsafe { callback(closure, &ffi) };
    }
    done
}
