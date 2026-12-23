/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::{
    ffi::CString,
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
};

use crate::{ipc_server::ClientEnvironment, CrashHelperInstance};
use anyhow::Result;
use nix::{
    sys::wait::{waitpid, WaitPidFlag},
    unistd::{execv, fork, ForkResult},
};

pub(crate) const PROXY_RENDEZ_VOUS: bool = false;

impl CrashHelperInstance {
    pub(crate) fn report_crash(
        &self,
        minidump: &Path,
        _environment: ClientEnvironment,
    ) -> Result<()> {
        let mut extra = PathBuf::from(minidump);
        extra.set_extension("extra");

        let command = c"/system/bin/am";
        let mut args = vec![c"/system/bin/am", c"start-foreground-service"];

        // SAFETY: There are no nul bytes in the user serial number string.
        let user_serial_number = self
            .user_serial_number
            .map(|s| unsafe { CString::new(s.to_string().as_bytes()).unwrap_unchecked() });
        if let Some(ref user_serial_number) = user_serial_number {
            args.push(c"--user");
            args.push(user_serial_number);
        }

        let crash_handler = CString::new(self.crash_handler.clone())?;
        let minidump = CString::new(minidump.as_os_str().as_bytes())?;
        let extra = CString::new(extra.as_os_str().as_bytes())?;

        args.extend([
            c"-a",
            c"org.mozilla.gecko.ACTION_CRASHED",
            c"-n",
            &crash_handler,
            c"--es",
            c"minidumpPath",
            &minidump,
            c"--es",
            c"extrasPath",
            &extra,
            c"--ez",
            c"fatal",
            c"true",
            c"--es",
            c"processVisibility",
            c"MAIN",
            c"--es",
            c"processType",
            c"main",
        ]);

        match unsafe { fork() }? {
            ForkResult::Child => {
                // Ignore failures, there's nothing we can do here.
                let _ = execv(&command, &args);
            }
            ForkResult::Parent { child } => {
                waitpid(child, Some(WaitPidFlag::__WALL))?;
            }
        }

        Ok(())
    }
}
