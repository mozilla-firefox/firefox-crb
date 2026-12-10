/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "ZipWriterModule.h"

#include "mozilla/StaticPrefs_network.h"
#include "nsIFile.h"
#include "nsZipWriter.h"

#ifndef XP_WIN
extern "C" nsresult zip_writer_get_native_path(nsIFile* aFile,
                                               nsACString* aPath) {
  return aFile->GetNativePath(*aPath);
}
#endif

namespace mozilla {

nsresult CreateZipWriter(REFNSIID aIID, void** aResult) {
  if (StaticPrefs::network_jar_use_rust_zip_writer()) {
    return new_zip_writer(aIID, aResult);
  }
  RefPtr<nsZipWriter> writer = new nsZipWriter();
  return writer->QueryInterface(aIID, aResult);
}

}  // namespace mozilla
