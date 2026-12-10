/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! The parts of the zip writer that don't depend on Gecko, so that they can
//! be unit tested.

pub mod copy;
pub mod format;

#[cfg(test)]
mod tests;
