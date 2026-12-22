/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "FileHydration.h"

#include "nsIFile.h"
#include "nsString.h"

#ifdef XP_WIN
#  include <windows.h>

#  include "nsWindowsHelpers.h"
#endif

namespace mozilla {

bool FileNeedsHydration(nsIFile* aFile) {
#ifdef XP_WIN
  constexpr DWORD kPlaceholderMask = FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS |
                                     FILE_ATTRIBUTE_RECALL_ON_OPEN |
                                     FILE_ATTRIBUTE_OFFLINE;

  nsAutoString path;
  if (NS_FAILED(aFile->GetPath(path))) {
    return false;
  }

  DWORD attributes = ::GetFileAttributesW(path.get());
  return attributes != INVALID_FILE_ATTRIBUTES &&
         !(attributes & FILE_ATTRIBUTE_DIRECTORY) &&
         (attributes & kPlaceholderMask);
#else
  return false;
#endif
}

nsresult GetHydratedFileSize(nsIFile* aFile, int64_t* aFileSize) {
  nsresult rv = aFile->GetFileSize(aFileSize);
  if (NS_FAILED(rv)) {
    return rv;
  }

  if (!FileNeedsHydration(aFile)) {
    return NS_OK;
  }

#ifdef XP_WIN
  nsAutoString path;
  if (NS_FAILED(aFile->GetPath(path))) {
    return NS_OK;
  }

  // Opening the file for reading makes the cloud provider hydrate it.
  nsAutoHandle handle(
      ::CreateFileW(path.get(), GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
  if (handle.get() == INVALID_HANDLE_VALUE) {
    return NS_OK;
  }

  LARGE_INTEGER size;
  if (::GetFileSizeEx(handle, &size)) {
    *aFileSize = size.QuadPart;
  }
#endif

  return NS_OK;
}

}  // namespace mozilla
