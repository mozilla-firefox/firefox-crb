/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Unwind info for SpiderMonkey's JIT code, as an `.eh_frame` section.
//!
//! SpiderMonkey's frames have a frame record at the frame pointer on every
//! architecture: the caller's frame pointer is at fp, the return address at
//! fp + 8, and the caller's sp is fp + 16. As DWARF CFI, this is
//! `DW_CFA_def_cfa fp, 16; DW_CFA_offset fp, -16; DW_CFA_offset ra, -8`.
//!
//! JIT code doesn't preserve the native callee-saved registers. The JIT entry
//! trampoline saves them, but at offsets that the CFI can't describe, so the
//! CFI marks them as undefined.

/// DWARF register numbers of the frame pointer, the return address and the
/// callee-saved registers that framehop tracks.
#[cfg(target_arch = "aarch64")]
mod regs {
    pub const FP: u8 = 29;
    pub const RA: u8 = 30;
    pub const CALLEE_SAVED: &[u8] = &[19, 20, 21, 22, 23, 24, 25, 26, 27, 28];
}
#[cfg(target_arch = "x86_64")]
mod regs {
    pub const FP: u8 = 6;
    pub const RA: u8 = 16;
    pub const CALLEE_SAVED: &[u8] = &[];
}
#[cfg(target_arch = "riscv64")]
mod regs {
    pub const FP: u8 = 8;
    pub const RA: u8 = 1;
    pub const CALLEE_SAVED: &[u8] = &[];
}
#[cfg(target_arch = "loongarch64")]
mod regs {
    pub const FP: u8 = 22;
    pub const RA: u8 = 1;
    pub const CALLEE_SAVED: &[u8] = &[];
}
#[cfg(target_arch = "mips64")]
mod regs {
    pub const FP: u8 = 30;
    pub const RA: u8 = 31;
    pub const CALLEE_SAVED: &[u8] = &[];
}

const DW_CFA_NOP: u8 = 0x00;
const DW_CFA_UNDEFINED: u8 = 0x07;
const DW_CFA_DEF_CFA: u8 = 0x0c;
const DW_CFA_OFFSET: u8 = 0x80;
const DW_EH_PE_UDATA4: u8 = 0x03;
const DATA_ALIGNMENT: i8 = -8;

/// Appends an entry with the given contents, preceded by its length and
/// padded with `DW_CFA_nop` to a multiple of 8 bytes.
fn push_entry(out: &mut Vec<u8>, contents: &[u8]) {
    let padded_len = (4 + contents.len()).next_multiple_of(8) - 4;
    out.extend_from_slice(&(padded_len as u32).to_le_bytes());
    out.extend_from_slice(contents);
    out.resize(out.len() + padded_len - contents.len(), DW_CFA_NOP);
}

/// Returns an `.eh_frame` with one FDE that covers `len` bytes from offset 0.
/// All register numbers and offsets are below 64, so each LEB128 value is
/// one byte.
pub fn spidermonkey_jit_eh_frame(len: u32) -> Vec<u8> {
    let mut cie = Vec::new();
    cie.extend_from_slice(&0u32.to_le_bytes()); // CIE id
    cie.push(1); // version
    cie.extend_from_slice(b"zR\0"); // augmentation
    cie.push(1); // code alignment factor
    cie.push((DATA_ALIGNMENT as u8) & 0x7f); // data alignment factor, SLEB128
    cie.push(regs::RA); // return address register
    cie.push(1); // augmentation data length
    cie.push(DW_EH_PE_UDATA4); // FDE pointer encoding
    cie.extend_from_slice(&[DW_CFA_DEF_CFA, regs::FP, 16]);
    cie.extend_from_slice(&[DW_CFA_OFFSET | regs::FP, (-16 / DATA_ALIGNMENT) as u8]);
    cie.extend_from_slice(&[DW_CFA_OFFSET | regs::RA, (-8 / DATA_ALIGNMENT) as u8]);
    for &reg in regs::CALLEE_SAVED {
        cie.extend_from_slice(&[DW_CFA_UNDEFINED, reg]);
    }

    let mut eh_frame = Vec::new();
    push_entry(&mut eh_frame, &cie);

    let fde_start = eh_frame.len();
    let mut fde = Vec::new();
    // The offset from this field to the start of the CIE.
    fde.extend_from_slice(&((fde_start + 4) as u32).to_le_bytes());
    fde.extend_from_slice(&0u32.to_le_bytes()); // initial location
    fde.extend_from_slice(&len.to_le_bytes()); // address range
    fde.push(0); // augmentation data length
    push_entry(&mut eh_frame, &fde);

    eh_frame.extend_from_slice(&0u32.to_le_bytes()); // terminator
    eh_frame
}
