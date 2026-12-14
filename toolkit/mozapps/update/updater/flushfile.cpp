/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "flushfile.h"

#include <stdlib.h>
#include "updatecommon.h"

#ifdef TEST_UPDATER
// Returns true if a test asks for flushing the specified file to fail.
// Matching is on the leaf name only, and exact.
static bool test_flush_fails(const NS_tchar* path) {
#  ifdef XP_WIN
  const wchar_t* failName = _wgetenv(L"MOZ_TEST_FLUSH_FAIL");
#  else
  const char* failName = getenv("MOZ_TEST_FLUSH_FAIL");
#  endif
  if (!failName || !*failName) {
    return false;
  }
  const NS_tchar* leaf = path;
  for (const NS_tchar* c = path; *c; ++c) {
    if (*c == NS_T('\\') || *c == NS_T('/')) {
      leaf = c + 1;
    }
  }
  return !NS_tstrcmp(leaf, failName);
}
#endif

bool flush_file(FILE* aFile, const NS_tchar* aPath) {
#ifdef TEST_UPDATER
  if (test_flush_fails(aPath)) {
    LOG((
        "flush_file: TEST fault injection, pretending the flush failed: " LOG_S,
        aPath));
    return false;
  }
#endif
  int error;
  switch (FlushFileToDisk(aFile, error)) {
    case FlushResult::Flushed:
      return true;
    case FlushResult::Unsupported:
      LOG(("flush_file: flushing is not supported, err: %d, file: " LOG_S,
           error, aPath));
      return true;
    case FlushResult::Failed:
      break;
  }
  LOG(("flush_file: failed to flush, err: %d, file: " LOG_S, error, aPath));
  return false;
}
