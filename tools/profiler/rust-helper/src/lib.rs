/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

extern crate memmap2;
extern crate rustc_demangle;
extern crate thin_vec;
extern crate uuid;

#[cfg(feature = "parse_elf")]
extern crate object;

mod compact_symbol_table;

#[cfg(feature = "parse_elf")]
mod elf;

#[cfg(feature = "parse_elf")]
use memmap2::MmapOptions;
#[cfg(feature = "parse_elf")]
use std::fs::File;

use compact_symbol_table::CompactSymbolTable;
use rustc_demangle::try_demangle;
#[cfg(all(feature = "unwind", target_os = "macos"))]
use std::ffi::c_void;
use std::ffi::CStr;
use std::mem;
use std::os::raw::c_char;
use std::ptr;

#[cfg(feature = "unwind")]
pub use framehop_in_process::{
    Unwinder as InProcessUnwinder, UnwinderCache as InProcessUnwinderCache,
};

#[cfg(feature = "unwind")]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_create_unwinder() -> *mut InProcessUnwinder {
    let unwinder = Box::new(InProcessUnwinder::new());
    Box::into_raw(unwinder)
}

#[cfg(feature = "unwind")]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_destroy_unwinder(unwinder: *mut InProcessUnwinder) {
    let _ = unsafe { Box::from_raw(unwinder) };
}

#[cfg(feature = "unwind")]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_create_unwinder_cache() -> *mut InProcessUnwinderCache {
    let cache = Box::new(InProcessUnwinderCache::new());
    Box::into_raw(cache)
}

#[cfg(feature = "unwind")]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_destroy_unwinder_cache(
    cache: *mut InProcessUnwinderCache,
) {
    let _ = unsafe { Box::from_raw(cache) };
}

#[cfg(all(feature = "unwind", target_os = "macos"))]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_add_module_macho(
    unwinder: &mut InProcessUnwinder,
    base_ptr: *const c_void,
) {
    let _ = unwinder.add_module_macho(base_ptr);
}

#[cfg(all(feature = "unwind", target_os = "macos"))]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_remove_module_macho(
    unwinder: &mut InProcessUnwinder,
    base_ptr: *const c_void,
) {
    unwinder.remove_module_macho(base_ptr);
}

#[cfg(all(feature = "unwind", target_arch = "aarch64"))]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_walk_stack_aarch64(
    unwinder: &InProcessUnwinder,
    pc: u64,
    lr: u64,
    fp: u64,
    sp: *const u64,
    stack_base: *const u64,
    cache: &mut InProcessUnwinderCache,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
    output_count: *mut usize,
) {
    let regs = framehop_in_process::Regs::new(pc, lr, sp as usize as u64, fp);
    let len = stack_base.offset_from(sp) as usize;
    let stack_mem = std::slice::from_raw_parts(sp as *const usize, len);
    let pcs = std::slice::from_raw_parts_mut(output_pc_buf, output_buf_len);
    let sps = std::slice::from_raw_parts_mut(output_sp_buf, output_buf_len);
    *output_count = unwinder.walk_stack_and_collect(&regs, stack_mem, cache, pcs, sps);
}

#[cfg(all(feature = "unwind", target_arch = "x86_64"))]
#[no_mangle]
pub unsafe extern "C" fn profiler_unwind_walk_stack_x86_64(
    unwinder: &InProcessUnwinder,
    ip: u64,
    bp: u64,
    sp: *const u64,
    stack_base: *const u64,
    cache: &mut InProcessUnwinderCache,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
    output_count: *mut usize,
) {
    let regs = framehop_in_process::Regs::new(ip, sp as usize as u64, bp);
    let len = stack_base.offset_from(sp) as usize;
    let stack_mem = std::slice::from_raw_parts(sp as *const usize, len);
    let pcs = std::slice::from_raw_parts_mut(output_pc_buf, output_buf_len);
    let sps = std::slice::from_raw_parts_mut(output_sp_buf, output_buf_len);
    *output_count = unwinder.walk_stack_and_collect(&regs, stack_mem, cache, pcs, sps);
}

#[cfg(feature = "parse_elf")]
pub fn get_compact_symbol_table_from_file(
    debug_path: &str,
    breakpad_id: Option<&str>,
) -> Option<CompactSymbolTable> {
    let file = File::open(debug_path).ok()?;
    let buffer = unsafe { MmapOptions::new().map(&file).ok()? };
    elf::get_compact_symbol_table(&buffer, breakpad_id)
}

#[cfg(not(feature = "parse_elf"))]
pub fn get_compact_symbol_table_from_file(
    _debug_path: &str,
    _breakpad_id: Option<&str>,
) -> Option<CompactSymbolTable> {
    None
}

#[no_mangle]
pub unsafe extern "C" fn profiler_get_symbol_table(
    debug_path: *const c_char,
    breakpad_id: *const c_char,
    symbol_table: &mut CompactSymbolTable,
) -> bool {
    let debug_path = CStr::from_ptr(debug_path).to_string_lossy();
    let breakpad_id = if breakpad_id.is_null() {
        None
    } else {
        match CStr::from_ptr(breakpad_id).to_str() {
            Ok(s) => Some(s),
            Err(_) => return false,
        }
    };

    match get_compact_symbol_table_from_file(&debug_path, breakpad_id.map(|id| id.as_ref())) {
        Some(mut st) => {
            std::mem::swap(symbol_table, &mut st);
            true
        }
        None => false,
    }
}

#[no_mangle]
pub unsafe extern "C" fn profiler_demangle_rust(
    mangled: *const c_char,
    buffer: *mut c_char,
    buffer_len: usize,
) -> bool {
    assert!(!mangled.is_null());
    assert!(!buffer.is_null());

    if buffer_len == 0 {
        return false;
    }

    let buffer: *mut u8 = mem::transmute(buffer);
    let mangled = match CStr::from_ptr(mangled).to_str() {
        Ok(s) => s,
        Err(_) => return false,
    };

    match try_demangle(mangled) {
        Ok(demangled) => {
            let mut demangled = format!("{:#}", demangled);
            if !demangled.is_ascii() {
                return false;
            }
            demangled.truncate(buffer_len - 1);

            let bytes = demangled.as_bytes();
            ptr::copy(bytes.as_ptr(), buffer, bytes.len());
            ptr::write(buffer.offset(bytes.len() as isize), 0);
            true
        }
        Err(_) => false,
    }
}
