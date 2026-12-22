/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <windows.h>

#include "gtest/gtest.h"
#include "mozilla/FileHydration.h"
#include "mozilla/gtest/MozAssertions.h"
#include "nsDirectoryServiceDefs.h"
#include "nsDirectoryServiceUtils.h"
#include "nsIFile.h"
#include "nsIOutputStream.h"
#include "nsNetUtil.h"
#include "nsString.h"
#include "nsWindowsHelpers.h"

using namespace mozilla;

// A real cloud files placeholder needs a registered sync root and a provider
// whose placeholder size differs from the hydrated content, which we cannot
// set up here. Instead we mark an ordinary file as offline, which makes
// GetHydratedFileSize take its placeholder path. This only checks that this
// path reports the correct size and does not leave the file open; as the
// attributes of an ordinary file already report the right size, it does not
// reproduce a stale placeholder size.
TEST(FileHydration, OfflineFile)
{
  constexpr uint32_t kSize = 12345;

  nsCOMPtr<nsIFile> file;
  ASSERT_NS_SUCCEEDED(
      NS_GetSpecialDirectory(NS_OS_TEMP_DIR, getter_AddRefs(file)));
  ASSERT_NS_SUCCEEDED(file->Append(u"hydration_test.bin"_ns));
  ASSERT_NS_SUCCEEDED(file->CreateUnique(nsIFile::NORMAL_FILE_TYPE, 0600));

  {
    nsCOMPtr<nsIOutputStream> stream;
    ASSERT_NS_SUCCEEDED(
        NS_NewLocalFileOutputStream(getter_AddRefs(stream), file));
    nsAutoCString data;
    data.SetLength(kSize);
    memset(data.BeginWriting(), 'x', kSize);
    uint32_t written = 0;
    ASSERT_NS_SUCCEEDED(stream->Write(data.get(), data.Length(), &written));
    ASSERT_EQ(written, kSize);
    ASSERT_NS_SUCCEEDED(stream->Close());
  }

  EXPECT_FALSE(FileNeedsHydration(file));

  nsAutoString path;
  ASSERT_NS_SUCCEEDED(file->GetPath(path));
  ASSERT_TRUE(::SetFileAttributesW(path.get(), FILE_ATTRIBUTE_OFFLINE));
  ASSERT_TRUE(::GetFileAttributesW(path.get()) & FILE_ATTRIBUTE_OFFLINE);

  EXPECT_TRUE(FileNeedsHydration(file));

  int64_t size = 0;
  EXPECT_NS_SUCCEEDED(GetHydratedFileSize(file, &size));
  EXPECT_EQ(size, int64_t(kSize));

  nsAutoHandle exclusive(::CreateFileW(path.get(), GENERIC_READ, 0, nullptr,
                                       OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL,
                                       nullptr));
  EXPECT_NE(exclusive.get(), INVALID_HANDLE_VALUE);
  exclusive.reset();

  EXPECT_NS_SUCCEEDED(file->Remove(false));
}
