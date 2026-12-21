/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

mod compact_symbol_table;

#[cfg(feature = "parse_elf")]
mod elf;

#[cfg(feature = "unwind")]
mod jit_unwind_info;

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
pub use framehop_in_process::{Unwinder as InProcessUnwinder, Walker as InProcessWalker};

/// Creates the unwinder. It is never destroyed, so walkers can borrow it for
/// `'static`.
#[cfg(feature = "unwind")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_create_unwinder() -> *const InProcessUnwinder {
    Box::into_raw(Box::new(InProcessUnwinder::new()))
}

#[cfg(feature = "unwind")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_create_walker(
    unwinder: &'static InProcessUnwinder,
) -> *mut InProcessWalker<'static> {
    Box::into_raw(Box::new(unwinder.walker()))
}

#[cfg(feature = "unwind")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_destroy_walker(walker: *mut InProcessWalker<'static>) {
    let _ = unsafe { Box::from_raw(walker) };
}

/// Adds SpiderMonkey's JIT code range, `start..start + len`, with unwind info
/// that describes SpiderMonkey's frame layout.
#[cfg(feature = "unwind")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_add_jit_code_range(
    unwinder: &InProcessUnwinder,
    start: usize,
    len: usize,
) {
    // The .eh_frame FDE stores the range length in 32 bits. SpiderMonkey
    // reserves less than 2 GiB for JIT code (MaxCodeBytesPerProcess), so this
    // only fails if that limit grows past 4 GiB. Then the unwinder has no
    // unwind info for JIT code.
    let Ok(len) = u32::try_from(len) else {
        return;
    };
    let start = start as u64;
    let _ = unwinder.add_code_range_with_eh_frame(
        "SpiderMonkey JIT".to_string(),
        start..start + u64::from(len),
        jit_unwind_info::spidermonkey_jit_eh_frame(len),
    );
}

#[cfg(all(feature = "unwind", target_os = "macos"))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_add_module_macho(
    unwinder: &InProcessUnwinder,
    base_ptr: *const c_void,
) {
    let _ = unsafe { unwinder.add_module_macho(base_ptr) };
}

#[cfg(all(feature = "unwind", target_os = "macos"))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_remove_module_macho(
    unwinder: &InProcessUnwinder,
    base_ptr: *const c_void,
) {
    unsafe { unwinder.remove_module_macho(base_ptr) };
}

/// Brings the module list up to date. See
/// `framehop_in_process::Unwinder::refresh_modules`.
#[cfg(all(
    feature = "unwind",
    any(target_os = "linux", target_os = "android", target_os = "freebsd")
))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_refresh_modules_elf(unwinder: &InProcessUnwinder) {
    unsafe { unwinder.refresh_modules() };
}

/// Walks with `walker`, or with a walker that is made for this walk if
/// `walker` is null.
#[cfg(feature = "unwind")]
unsafe fn walk(
    unwinder: &'static InProcessUnwinder,
    walker: *mut InProcessWalker<'static>,
    regs: &framehop_in_process::Regs,
    sp: *const u64,
    stack_base: *const u64,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
) -> usize {
    let stack = sp as *const usize..stack_base as *const usize;
    let pcs = unsafe { std::slice::from_raw_parts_mut(output_pc_buf, output_buf_len) };
    let sps = unsafe { std::slice::from_raw_parts_mut(output_sp_buf, output_buf_len) };
    match unsafe { walker.as_mut() } {
        Some(walker) => unsafe { walker.walk_stack_and_collect(regs, stack, pcs, sps) },
        None => unsafe {
            unwinder
                .walker()
                .walk_stack_and_collect(regs, stack, pcs, sps)
        },
    }
}

#[cfg(all(feature = "unwind", target_arch = "aarch64"))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_walk_stack_aarch64(
    unwinder: &'static InProcessUnwinder,
    walker: *mut InProcessWalker<'static>,
    pc: u64,
    lr: u64,
    fp: u64,
    sp: *const u64,
    stack_base: *const u64,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
    output_count: *mut usize,
) {
    // TODO(bug 1876653): Strip pointer authentication bits from return
    // addresses, which arm64e builds sign.
    let regs = framehop_in_process::Regs::new(pc, lr, sp as usize as u64, fp);
    unsafe {
        *output_count = walk(
            unwinder,
            walker,
            &regs,
            sp,
            stack_base,
            output_pc_buf,
            output_sp_buf,
            output_buf_len,
        )
    };
}

#[cfg(all(feature = "unwind", target_arch = "x86_64"))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_walk_stack_x86_64(
    unwinder: &'static InProcessUnwinder,
    walker: *mut InProcessWalker<'static>,
    ip: u64,
    bp: u64,
    sp: *const u64,
    stack_base: *const u64,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
    output_count: *mut usize,
) {
    let regs = framehop_in_process::Regs::new(ip, sp as usize as u64, bp);
    unsafe {
        *output_count = walk(
            unwinder,
            walker,
            &regs,
            sp,
            stack_base,
            output_pc_buf,
            output_sp_buf,
            output_buf_len,
        )
    };
}

#[cfg(all(
    feature = "unwind",
    any(
        target_arch = "riscv64",
        target_arch = "loongarch64",
        all(target_arch = "mips64", target_endian = "little")
    )
))]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_unwind_walk_stack_riscv64_loongarch64_mips64(
    unwinder: &'static InProcessUnwinder,
    walker: *mut InProcessWalker<'static>,
    pc: u64,
    ra: u64,
    fp: u64,
    sp: *const u64,
    stack_base: *const u64,
    output_pc_buf: *mut usize,
    output_sp_buf: *mut usize,
    output_buf_len: usize,
    output_count: *mut usize,
) {
    let regs = framehop_in_process::Regs::new(pc, ra, sp as usize as u64, fp);
    unsafe {
        *output_count = walk(
            unwinder,
            walker,
            &regs,
            sp,
            stack_base,
            output_pc_buf,
            output_sp_buf,
            output_buf_len,
        )
    };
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

#[unsafe(no_mangle)]
pub unsafe extern "C" fn profiler_get_symbol_table(
    debug_path: *const c_char,
    breakpad_id: *const c_char,
    symbol_table: &mut CompactSymbolTable,
) -> bool {
    let debug_path = unsafe { CStr::from_ptr(debug_path) }.to_string_lossy();
    let breakpad_id = if breakpad_id.is_null() {
        None
    } else {
        match unsafe { CStr::from_ptr(breakpad_id) }.to_str() {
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

#[unsafe(no_mangle)]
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

    let buffer: *mut u8 = unsafe { mem::transmute(buffer) };
    let mangled = match unsafe { CStr::from_ptr(mangled) }.to_str() {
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
            unsafe {
                ptr::copy(bytes.as_ptr(), buffer, bytes.len());
                ptr::write(buffer.offset(bytes.len() as isize), 0);
            }
            true
        }
        Err(_) => false,
    }
}
