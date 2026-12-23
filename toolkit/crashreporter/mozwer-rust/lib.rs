/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

use crash_helper_client::report_external_exception;
use crash_helper_common::{get_last_error, Pid};
use std::{
    convert::TryInto,
    ffi::c_void,
    mem::{size_of, zeroed},
    os::windows::io::{
        AsHandle, AsRawHandle, BorrowedHandle, FromRawHandle, OwnedHandle, RawHandle,
    },
    ptr::null_mut,
};
use windows_sys::{
    core::{BOOL, HRESULT, PWSTR},
    Wdk::System::Threading::{NtQueryInformationProcess, ProcessBasicInformation},
    Win32::{
        Foundation::{
            SetLastError, ERROR_INSUFFICIENT_BUFFER, ERROR_SUCCESS, E_UNEXPECTED, FALSE, HANDLE,
            STATUS_SUCCESS, S_OK, TRUE, WIN32_ERROR,
        },
        Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, IsTokenRestricted,
            TokenIntegrityLevel, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        },
        System::{
            ErrorReporting::WER_RUNTIME_EXCEPTION_INFORMATION,
            SystemServices::SECURITY_MANDATORY_MEDIUM_RID,
            Threading::{
                GetProcessId, OpenProcess, OpenProcessToken, TerminateProcess, PROCESS_ALL_ACCESS,
                PROCESS_BASIC_INFORMATION,
            },
        },
    },
};

#[allow(clippy::upper_case_acronyms)]
type DWORD = u32;
#[allow(clippy::upper_case_acronyms)]
type ULONG = u32;
#[allow(clippy::upper_case_acronyms)]
type PVOID = *mut c_void;
#[allow(clippy::upper_case_acronyms)]
type PBOOL = *mut BOOL;
#[allow(clippy::upper_case_acronyms)]
type PDWORD = *mut DWORD;
#[allow(non_camel_case_types)]
type PWER_RUNTIME_EXCEPTION_INFORMATION = *mut WER_RUNTIME_EXCEPTION_INFORMATION;

// This value comes from GeckoProcessTypes.inc
static MAIN_PROCESS_TYPE: u32 = 0;

/// # Safety
///
/// The parameters must point to valid objects, the Windows Error Reporting
/// service guarantees this.
#[no_mangle]
pub unsafe extern "C" fn OutOfProcessExceptionEventCallback(
    context: PVOID,
    exception_information: PWER_RUNTIME_EXCEPTION_INFORMATION,
    b_ownership_claimed: PBOOL,
    _wsz_event_name: PWSTR,
    _pch_size: PDWORD,
    _dw_signature_count: PDWORD,
) -> HRESULT {
    let result = out_of_process_exception_event_callback(context, exception_information);

    match result {
        Ok(_) => {
            // SAFETY: `b_ownership_claimed` is guaranteed to point to a valid
            // block of memory and `hProcess` is a valid process handle.
            unsafe {
                // Inform WER that we claim ownership of this crash
                *b_ownership_claimed = TRUE;
                // Make sure that the process shuts down
                TerminateProcess((*exception_information).hProcess, 1);
            }
            S_OK
        }
        Err(_) => E_UNEXPECTED,
    }
}

#[no_mangle]
pub extern "C" fn OutOfProcessExceptionEventSignatureCallback(
    _context: PVOID,
    _exception_information: PWER_RUNTIME_EXCEPTION_INFORMATION,
    _w_index: DWORD,
    _wsz_name: PWSTR,
    _ch_name: PDWORD,
    _wsz_value: PWSTR,
    _ch_value: PDWORD,
) -> HRESULT {
    S_OK
}

/// # Safety
///
/// The parameters must point to valid objects, the Windows Error Reporting
/// service guarantees this.
#[no_mangle]
pub unsafe extern "C" fn OutOfProcessExceptionEventDebuggerLaunchCallback(
    _context: PVOID,
    _exception_information: PWER_RUNTIME_EXCEPTION_INFORMATION,
    b_is_custom_debugger: PBOOL,
    _wsz_debugger_launch: PWSTR,
    _ch_debugger_launch: PDWORD,
    _b_is_debugger_autolaunch: PBOOL,
) -> HRESULT {
    // SAFETY: `*b_is_custom_debugger` is guaranteed to point to a valid block
    // of memory.
    unsafe {
        *b_is_custom_debugger = FALSE;
    }

    S_OK
}

type Result<T> = std::result::Result<T, ()>;

fn out_of_process_exception_event_callback(
    context: PVOID,
    exception_information: PWER_RUNTIME_EXCEPTION_INFORMATION,
) -> Result<()> {
    // SAFETY: `exception_information` is guaranteed to point to an object of
    // type `WER_RUNTIME_EXCEPTION_INFORMATION` and is alive for the entire
    // duration of this function call.
    let exception_information = unsafe { &mut *exception_information };

    // SAFETY: The `hProcess` field is guaranteed to be a valid process handle
    let process =
        unsafe { BorrowedHandle::borrow_raw(exception_information.hProcess as RawHandle) };

    if exception_information.bIsFatal == FALSE {
        // We do not report non-fatal events, though we might in the future.
        // We suspect these should be mostly hangs.
        return Err(());
    }

    let process_type: u32 = (context as usize).try_into().map_err(|_| ())?;
    let parent_pid = if process_type == MAIN_PROCESS_TYPE {
        match is_sandboxed_process(process) {
            Ok(false) => get_process_id(process)?,
            _ => {
                // The parent process should never be sandboxed, bail out so the
                // process which is impersonating it gets killed right away. Also
                // bail out if is_sandboxed_process() failed while checking.
                return Ok(());
            }
        }
    } else {
        let parent_process = get_parent_process(process)?;
        get_process_id(parent_process.as_handle())?
    };

    handle_process_crash(exception_information, parent_pid)
}

fn get_parent_process(process: BorrowedHandle) -> Result<OwnedHandle> {
    let pbi = get_process_basic_information(process)?;
    get_process_handle(pbi.InheritedFromUniqueProcessId as u32)
}

fn handle_process_crash(
    exception_information: PWER_RUNTIME_EXCEPTION_INFORMATION,
    parent_pid: Pid,
) -> Result<()> {
    // SAFETY: The `hProcess` field is guaranteed to contain a valid handle.
    let process =
        unsafe { BorrowedHandle::borrow_raw((*exception_information).hProcess as RawHandle) };
    // SAFETY: The `hThread` field is guaranteed to contain a valid handle
    let thread =
        unsafe { BorrowedHandle::borrow_raw((*exception_information).hThread as RawHandle) };

    // SAFETY: All the pointers going into this function are guaranteed to be
    // valid and will only be read from.
    unsafe {
        report_external_exception(
            parent_pid,
            process,
            thread,
            &raw mut (*exception_information).exceptionRecord,
            &raw mut (*exception_information).context,
        );
    }

    Ok(())
}

fn get_process_id(process: BorrowedHandle) -> Result<DWORD> {
    // SAFETY: `process` is guaranteed to be a valid handle.
    match unsafe { GetProcessId(process.as_raw_handle() as HANDLE) } {
        0 => Err(()),
        pid => Ok(pid),
    }
}

fn get_process_handle(pid: DWORD) -> Result<OwnedHandle> {
    // SAFETY: This is always safe to call.
    let handle = unsafe { OpenProcess(PROCESS_ALL_ACCESS, FALSE, pid) };
    if !handle.is_null() {
        // SAFETY: `handle` is guaranteed to contain a valid handle here
        Ok(unsafe { OwnedHandle::from_raw_handle(handle as RawHandle) })
    } else {
        Err(())
    }
}

fn get_process_basic_information(process: BorrowedHandle) -> Result<PROCESS_BASIC_INFORMATION> {
    // SAFETY: A zero-initialized `PROCESS_BASIC_INFORMATION` structure is
    // considered valid.
    let mut pbi: PROCESS_BASIC_INFORMATION = unsafe { zeroed() };
    let mut length: ULONG = 0;
    // SAFETY: All the pointers going into this call point to stack-allocated
    // variables and `process` is guaranteed to be a valid handle.
    let result = unsafe {
        NtQueryInformationProcess(
            process.as_raw_handle() as HANDLE,
            ProcessBasicInformation,
            &mut pbi as *mut _ as _,
            size_of::<PROCESS_BASIC_INFORMATION>().try_into().unwrap(),
            &mut length,
        )
    };

    if result != STATUS_SUCCESS {
        return Err(());
    }

    Ok(pbi)
}

fn is_sandboxed_process(process: BorrowedHandle) -> Result<bool> {
    let mut token: HANDLE = null_mut();
    // SAFETY: All the pointers going into this call point to stack-allocated
    // variables and `process` is guaranteed to be a valid handle.
    let res = unsafe {
        OpenProcessToken(
            process.as_raw_handle() as HANDLE,
            TOKEN_QUERY,
            &mut token as *mut _,
        )
    };

    if res != TRUE {
        return Err(());
    }

    // SAFETY: We've just checked that `OpenProcessToken` returned a valid token handle.
    let token = unsafe { OwnedHandle::from_raw_handle(token as RawHandle) };
    // SAFETY: `token` is guaranteed to be a valid handle.
    let is_restricted = unsafe { IsTokenRestricted(token.as_raw_handle() as HANDLE) } != FALSE;

    set_last_error(ERROR_SUCCESS);
    let mut buffer_size: DWORD = 0;
    // SAFETY: All the pointers going into this call point to stack-allocated
    // variables and `token` is guaranteed to be a valid handle.
    let res = unsafe {
        GetTokenInformation(
            token.as_raw_handle() as HANDLE,
            TokenIntegrityLevel,
            null_mut(),
            0,
            &mut buffer_size as *mut _,
        )
    };

    if (res != FALSE) || (get_last_error() != ERROR_INSUFFICIENT_BUFFER) {
        return Err(());
    }

    let mut buffer: Vec<u8> = vec![Default::default(); buffer_size as usize];
    // SAFETY: All the pointers going into this call point to memory blocks we
    // own and `token` is guaranteed to be a valid handle.
    let res = unsafe {
        GetTokenInformation(
            token.as_raw_handle() as HANDLE,
            TokenIntegrityLevel,
            buffer.as_mut_ptr() as *mut _,
            buffer_size,
            &mut buffer_size as *mut _,
        )
    };
    if res != TRUE {
        return Err(());
    }

    // SAFETY: `buffer` is guaranteed to be valid and point to an object of the
    // appropriate size.
    let token_mandatory_label = &unsafe { *(buffer.as_ptr() as *const TOKEN_MANDATORY_LABEL) };
    let sid = token_mandatory_label.Label.Sid;

    // We're not checking for errors in the following two calls because these
    // functions can only fail if provided with an invalid SID and we know the
    // one we obtained from `GetTokenInformation()` is valid.

    // SAFETY: `sid` is a valid pointer
    let sid_subauthority_count = unsafe { *GetSidSubAuthorityCount(sid) - 1u8 };
    // SAFETY: `sid` is a valid pointer
    let integrity_level = unsafe { *GetSidSubAuthority(sid, sid_subauthority_count.into()) };

    Ok((integrity_level < SECURITY_MANDATORY_MEDIUM_RID as u32) || is_restricted)
}

fn set_last_error(error: WIN32_ERROR) {
    // SAFETY: This is always safe to call
    unsafe { SetLastError(error) }
}
