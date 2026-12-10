/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "ZipWriterModule.h"

#include "nsIFile.h"

#ifndef XP_WIN
extern "C" nsresult zip_writer_get_native_path(nsIFile* aFile,
                                               nsACString* aPath) {
  return aFile->GetNativePath(*aPath);
}
#endif
