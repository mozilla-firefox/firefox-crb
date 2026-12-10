/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Conversions between PRTime and MS-DOS date/time values, using NSPR so that
//! local time handling matches the zip reader.

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct PRTimeParameters {
    tp_gmt_offset: i32,
    tp_dst_offset: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct PRExplodedTime {
    tm_usec: i32,
    tm_sec: i32,
    tm_min: i32,
    tm_hour: i32,
    tm_mday: i32,
    tm_month: i32,
    tm_year: i16,
    tm_wday: i8,
    tm_yday: i16,
    tm_params: PRTimeParameters,
}

type PRTimeParamFn = unsafe extern "C" fn(*const PRExplodedTime) -> PRTimeParameters;

extern "C" {
    fn PR_ExplodeTime(usecs: i64, params: PRTimeParamFn, exploded: *mut PRExplodedTime);
    fn PR_ImplodeTime(exploded: *const PRExplodedTime) -> i64;
    fn PR_NormalizeTime(time: *mut PRExplodedTime, params: PRTimeParamFn);
    fn PR_LocalTimeParameters(gmt: *const PRExplodedTime) -> PRTimeParameters;
    fn PR_GMTParameters(gmt: *const PRExplodedTime) -> PRTimeParameters;
}

/// Converts a PRTime (microseconds since the epoch) into local MS-DOS
/// `(time, date)` fields. Returns `None` for dates before 1980.
pub fn to_dos_time(time: i64) -> Option<(u16, u16)> {
    let mut t = PRExplodedTime::default();
    // SAFETY: `t` is a valid PRExplodedTime to write into.
    unsafe { PR_ExplodeTime(time, PR_LocalTimeParameters, &mut t) };
    if t.tm_year < 1980 {
        return None;
    }
    let dos_time = t.tm_sec / 2 + (t.tm_min << 5) + (t.tm_hour << 11);
    let dos_date = t.tm_mday + ((t.tm_month + 1) << 5) + ((i32::from(t.tm_year) - 1980) << 9);
    Some((dos_time as u16, dos_date as u16))
}

/// Converts local MS-DOS time and date fields into a PRTime. Note that on DST
/// shifts the hour that is valid in both zones can't be handled correctly.
pub fn from_dos_time(time: u16, date: u16) -> i64 {
    let mut t = PRExplodedTime {
        tm_hour: i32::from((time >> 11) & 0x1f),
        tm_min: i32::from((time >> 5) & 0x3f),
        tm_sec: i32::from(time & 0x1f) * 2,
        tm_year: ((date >> 9) + 1980) as i16,
        tm_month: i32::from((date >> 5) & 0x0f) - 1,
        tm_mday: i32::from(date & 0x1f),
        ..Default::default()
    };
    // SAFETY: `t` is a valid PRExplodedTime for all of these calls.
    unsafe {
        PR_NormalizeTime(&mut t, PR_GMTParameters);
        t.tm_params.tp_gmt_offset = PR_LocalTimeParameters(&t).tp_gmt_offset;
        PR_NormalizeTime(&mut t, PR_GMTParameters);
        t.tm_params.tp_dst_offset = PR_LocalTimeParameters(&t).tp_dst_offset;
        PR_ImplodeTime(&t)
    }
}
