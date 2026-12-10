/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef ZipWriterModule_h
#define ZipWriterModule_h

#include "nsID.h"
#include "nsStringFwd.h"

class nsIFile;

// Implemented in Rust.
extern "C" {
nsresult new_zip_writer(REFNSIID aIID, void** aResult);
#ifndef XP_WIN
nsresult zip_writer_get_native_path(nsIFile* aFile, nsACString* aPath);
#endif
}

namespace mozilla {

// Creates the Rust or the C++ nsIZipWriter, as selected by the
// network.jar.use_rust_zip_writer pref.
nsresult CreateZipWriter(REFNSIID aIID, void** aResult);

}  // namespace mozilla

#endif  // ZipWriterModule_h
