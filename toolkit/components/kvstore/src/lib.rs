/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

extern crate atomic_refcell;
extern crate crossbeam_utils;
extern crate libc;
extern crate moz_task;
extern crate nserror;
extern crate nsstring;
extern crate storage_variant;
extern crate thin_vec;
extern crate thiserror;
extern crate xpcom;

mod fs;
pub mod skv;

use libc::c_void;
use nserror::nsresult;
pub use skv::database::{Database, DatabaseError, GetOptions};
pub use skv::key::Key;
pub use skv::store::{Store, StoreError, StorePath};
pub use skv::value::Value;
use std::ptr;
use xpcom::nsIID;

/// # Safety
/// `result` must point to writable storage for an XPCOM interface pointer.
#[no_mangle]
pub unsafe extern "C" fn nsSQLiteKeyValueServiceConstructor(
    iid: &nsIID,
    result: *mut *mut c_void,
) -> nsresult {
    *result = ptr::null_mut();

    let service = skv::interface::KeyValueService::new();
    service.QueryInterface(iid, result)
}
