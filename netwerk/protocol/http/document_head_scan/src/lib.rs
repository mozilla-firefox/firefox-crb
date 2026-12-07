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
    // A slice's pointer is never null, even when it is empty.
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

/// Scans the head of the HTML document in `data[..len]` and calls `callback`
/// with `closure` once per hint found, in document order, for at most
/// `max_hints` hints.  Only the first 64 KiB are looked at.  `charset_known`
/// says the response gave the document's encoding.  Returns false if more of
/// the document could still add hints.
///
/// # Safety
///
/// `data` must be null with `len` 0, or point to `len` readable bytes that
/// stay valid and unchanged until this returns.  `callback` must be safe to
/// call with `closure`, and must not keep the hint or its bytes.
#[no_mangle]
pub unsafe extern "C" fn document_head_scan(
    data: *const u8,
    len: usize,
    max_hints: usize,
    charset_known: bool,
    callback: DocumentHeadHintCallback,
    closure: *mut c_void,
) -> bool {
    let input: &[u8] = if data.is_null() || len == 0 {
        &[]
    } else if len > isize::MAX as usize {
        // Not a valid slice length; can't come from a real buffer.
        return true;
    } else {
        // SAFETY: the caller guarantees `len` readable bytes at `data` for
        // the duration of this call, and the length fits a slice.
        unsafe { std::slice::from_raw_parts(data, len) }
    };

    let mut hints = Vec::new();
    let done = scan::scan_document(input, max_hints, charset_known, &mut hints);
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
