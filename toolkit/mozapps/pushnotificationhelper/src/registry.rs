/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Reads the record of running helpers that Firefox keeps under
//! `HKCU\Software\<vendor>\<app>\Notification Helper`. Each value is named
//! `<install directory>|<profile directory>`.

use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};

use mozbuild::config::{MOZ_APP_BASENAME, MOZ_APP_VENDOR};
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_64KEY,
};

use crate::lifecycle::path_key;

const SEPARATOR: char = '|';

/// Registry limit for the length of a value name, in characters.
const MAX_VALUE_NAME_LEN: usize = 16383;

struct OwnedKey(HKEY);

impl Drop for OwnedKey {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful RegOpenKeyExW and is closed
        // only here.
        unsafe { RegCloseKey(self.0) };
    }
}

fn key_path() -> Vec<u16> {
    format!("Software\\{MOZ_APP_VENDOR}\\{MOZ_APP_BASENAME}\\Notification Helper\0")
        .encode_utf16()
        .collect()
}

fn value_names() -> Result<Vec<String>, String> {
    let path = key_path();
    let mut key: HKEY = std::ptr::null_mut();

    // SAFETY: `path` is NUL terminated and outlives the call, and `key` is a
    // valid out pointer.
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            path.as_ptr(),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut key,
        )
    };
    match status {
        ERROR_SUCCESS => {}
        // A missing key means nothing has been recorded.
        ERROR_FILE_NOT_FOUND => return Ok(Vec::new()),
        error => return Err(format!("RegOpenKeyExW failed: {error}")),
    }
    let key = OwnedKey(key);

    let mut names = Vec::new();
    let mut buffer = vec![0u16; MAX_VALUE_NAME_LEN + 1];

    for index in 0.. {
        let mut length = buffer.len() as u32;

        // SAFETY: `key` is open, `buffer` holds `length` code units, and the
        // unused out pointers are allowed to be null.
        let status = unsafe {
            RegEnumValueW(
                key.0,
                index,
                buffer.as_mut_ptr(),
                &mut length,
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };

        match status {
            ERROR_SUCCESS => names.push(
                OsString::from_wide(&buffer[..length as usize])
                    .to_string_lossy()
                    .into_owned(),
            ),
            ERROR_NO_MORE_ITEMS => break,
            error => return Err(format!("RegEnumValueW failed: {error}")),
        }
    }

    Ok(names)
}

/// The profile directories recorded for the installation at `install`, in
/// registry order. Entries of other installations are skipped.
fn profiles_for_install(names: &[String], install: &Path) -> Vec<PathBuf> {
    let install_key = path_key(install);

    names
        .iter()
        .filter_map(|name| {
            let (recorded_install, profile) = name.split_once(SEPARATOR)?;
            (path_key(Path::new(recorded_install)) == install_key).then(|| PathBuf::from(profile))
        })
        .collect()
}

/// The recorded profiles of the installation at `install` whose directory
/// still exists.
pub fn recorded_profiles(install: &Path) -> Result<Vec<PathBuf>, String> {
    let mut profiles = profiles_for_install(&value_names()?, install);
    profiles.retain(|profile| profile.is_dir());
    Ok(profiles)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn only_this_installations_profiles_are_returned() {
        let recorded = names(&[
            r"c:\firefox|c:\profiles\a",
            r"c:\other firefox|c:\profiles\b",
            r"c:\firefox|c:\profiles\c",
        ]);

        assert_eq!(
            profiles_for_install(&recorded, Path::new(r"c:\firefox")),
            vec![
                PathBuf::from(r"c:\profiles\a"),
                PathBuf::from(r"c:\profiles\c")
            ]
        );
    }

    #[test]
    fn the_install_directory_ignores_case() {
        let recorded = names(&[r"C:\Program Files\Mozilla Firefox|c:\profiles\a"]);

        assert_eq!(
            profiles_for_install(&recorded, Path::new(r"c:\program files\mozilla firefox")),
            vec![PathBuf::from(r"c:\profiles\a")]
        );
    }

    #[test]
    fn a_name_without_a_separator_is_skipped() {
        let recorded = names(&[r"c:\firefox"]);

        assert!(profiles_for_install(&recorded, Path::new(r"c:\firefox")).is_empty());
    }

    #[test]
    fn nothing_recorded_gives_no_profiles() {
        assert!(profiles_for_install(&[], Path::new(r"c:\firefox")).is_empty());
    }
}
