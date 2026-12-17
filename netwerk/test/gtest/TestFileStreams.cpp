/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "nsCOMPtr.h"
#include "nsDirectoryServiceDefs.h"
#include "nsDirectoryServiceUtils.h"
#include "nsIFile.h"
#include "nsIFileStreams.h"
#include "nsISeekableStream.h"
#include "nsNetUtil.h"
#include "nsString.h"

// Closing an nsIFileInputStream that was created with DEFER_OPEN but never
// actually opened (e.g. the channel's own copy of a DOM File/Blob upload,
// which nsHttpChannel may close early while nsHttpTransaction reads its own
// clone) must still leave it reopenable, the same as closing one that was
// actually opened.
TEST(TestFileStreams, CloseBeforeDeferredOpenThenReopen)
{
  nsCOMPtr<nsIFile> base;
  ASSERT_EQ(NS_OK,
            NS_GetSpecialDirectory(NS_OS_TEMP_DIR, getter_AddRefs(base)));
  nsCOMPtr<nsIFile> file;
  base->Clone(getter_AddRefs(file));
  file->AppendNative("file_input_stream_defer_open_test"_ns);
  ASSERT_EQ(NS_OK, file->CreateUnique(nsIFile::NORMAL_FILE_TYPE, 0600));

  nsCOMPtr<nsIOutputStream> out;
  ASSERT_EQ(NS_OK, NS_NewLocalFileOutputStream(getter_AddRefs(out), file));
  uint32_t written;
  ASSERT_EQ(NS_OK, out->Write("hello", 5, &written));
  ASSERT_EQ(5u, written);
  out->Close();

  nsCOMPtr<nsIFileInputStream> fileStream =
      do_CreateInstance("@mozilla.org/network/file-input-stream;1");
  ASSERT_EQ(NS_OK,
            fileStream->Init(file, -1, -1,
                              nsIFileInputStream::CLOSE_ON_EOF |
                                  nsIFileInputStream::REOPEN_ON_REWIND |
                                  nsIFileInputStream::DEFER_OPEN));

  // Nothing has read from the stream yet, so DEFER_OPEN means the file was
  // never actually opened. Closing it now must not corrupt its state.
  nsCOMPtr<nsIInputStream> stream(fileStream);
  stream->Close();

  nsCOMPtr<nsISeekableStream> seekable = do_QueryInterface(fileStream);
  ASSERT_EQ(NS_OK, seekable->Seek(nsISeekableStream::NS_SEEK_SET, 0));

  char buf[5];
  uint32_t count;
  ASSERT_EQ(NS_OK, stream->Read(buf, sizeof(buf), &count));
  ASSERT_EQ(5u, count);
  ASSERT_EQ(0, memcmp(buf, "hello", 5));

  file->Remove(false);
}
