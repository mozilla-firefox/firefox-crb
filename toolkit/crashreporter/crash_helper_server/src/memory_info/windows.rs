/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

use super::MemoryInfo;
use anyhow::{bail, Result};
use crash_helper_common::crash_annotations::CrashAnnotation::{
    AvailablePageFile, AvailablePhysicalMemory, AvailableVirtualMemory, SystemMemoryUsePercentage,
    TotalPageFile, TotalPhysicalMemory, TotalVirtualMemory,
};
use std::{
    cmp::min,
    mem::{size_of_val, MaybeUninit},
};
use windows_sys::Win32::{
    Foundation::TRUE,
    System::{
        ProcessStatus::{K32GetPerformanceInfo, PERFORMANCE_INFORMATION},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
    },
};

impl MemoryInfo {
    pub(crate) fn collect() -> MemoryInfo {
        let mut info = MemoryInfo::default();
        if let Ok(statex) = global_memory_status_ex() {
            info.add_annotation(
                SystemMemoryUsePercentage,
                min(statex.dwMemoryLoad, 100) as u64,
            );
            info.add_annotation(TotalVirtualMemory, statex.ullTotalVirtual as u64);
            info.add_annotation(AvailableVirtualMemory, statex.ullAvailVirtual as u64);
            info.add_annotation(TotalPhysicalMemory, statex.ullTotalPhys as u64);
            info.add_annotation(AvailablePhysicalMemory, statex.ullAvailPhys as u64);
        }

        if let Ok(pi) = get_performance_info() {
            let page_size = pi.PageSize as u64;

            if let Some(res) = (pi.CommitLimit as u64).checked_mul(page_size) {
                info.add_annotation(TotalPageFile, res);
            }

            if let Some(res) = (pi.CommitLimit as u64)
                .checked_sub(pi.CommitTotal as u64)
                .and_then(|cl| cl.checked_mul(page_size))
            {
                info.add_annotation(AvailablePageFile, res);
            }
        }

        info
    }
}

fn global_memory_status_ex() -> Result<MEMORYSTATUSEX> {
    let mut statex = MaybeUninit::<MEMORYSTATUSEX>::uninit();
    let statex_ptr = statex.as_mut_ptr();

    // SAFETY: The `statex` object is allocated on the stack and alive for the
    // entire duration of the `GlobalMemoryStatusEx()` call. It is marked as
    // correctly initialized only after having verified that the call returned
    // successfully.
    unsafe {
        (*statex_ptr).dwLength = size_of_val(&statex) as u32;
        let res = GlobalMemoryStatusEx(statex.as_mut_ptr());

        if res != 0 {
            Ok(statex.assume_init())
        } else {
            bail!("GlobalMemoryStatusEx() failed");
        }
    }
}

fn get_performance_info() -> Result<PERFORMANCE_INFORMATION> {
    let mut pi = MaybeUninit::<PERFORMANCE_INFORMATION>::uninit();

    // SAFETY: The `pi` object is allocated on the stack and alive for the
    // entire duration of the `K32GetPerformanceInfo()` call. It is marked as
    // correctly initialized only after having verified that the call returned
    // successfully.
    unsafe {
        let res = K32GetPerformanceInfo(pi.as_mut_ptr(), size_of_val(&pi) as u32);

        if res == TRUE {
            Ok(pi.assume_init())
        } else {
            bail!("K32GetPerformanceInfo() failed");
        }
    }
}
