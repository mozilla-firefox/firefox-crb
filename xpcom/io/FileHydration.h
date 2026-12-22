/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_FileHydration_h
#define mozilla_FileHydration_h

#include <cstdint>

#include "nscore.h"

class nsIFile;

namespace mozilla {

// Files managed by a cloud provider, like OneDrive on Windows, can be
// placeholders whose content is only downloaded ("hydrated") on access. Until
// then, nsIFile::GetFileSize may not report the size of the real content.

// Whether aFile is a placeholder whose content may not be available locally.
// Always false on platforms other than Windows.
bool FileNeedsHydration(nsIFile* aFile);

// Like nsIFile::GetFileSize, but hydrates a placeholder first. This may block
// until the cloud provider has downloaded the file. If hydrating fails, this
// reports the same size as nsIFile::GetFileSize.
nsresult GetHydratedFileSize(nsIFile* aFile, int64_t* aFileSize);

}  // namespace mozilla

#endif  // mozilla_FileHydration_h
