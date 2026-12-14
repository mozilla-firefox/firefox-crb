/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "flushfile.h"

#include <errno.h>
#include <stdlib.h>
#include <sys/stat.h>
#include "updatecommon.h"

#ifdef TEST_UPDATER
// Returns true if a test asks for flushing the specified file to fail.
// Matching is on the leaf name only, and exact.
static bool test_flush_fails(const NS_tchar* path, FlushKind kind) {
  const NS_tchar* envName = kind == FlushKind::Copy
                                ? NS_T("MOZ_TEST_COPY_FLUSH_FAIL")
                                : NS_T("MOZ_TEST_FLUSH_FAIL");
#  ifdef XP_WIN
  const wchar_t* failName = _wgetenv(envName);
#  else
  const char* failName = getenv(envName);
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

bool flush_file(FILE* aFile, const NS_tchar* aPath, FlushKind aKind) {
#ifdef TEST_UPDATER
  if (test_flush_fails(aPath, aKind)) {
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

#ifdef XP_WIN
bool flush_path(const NS_tchar* aPath, FlushKind aKind) {
  struct _stat64 ss;
  if (_wstat64(aPath, &ss) != 0) {
    LOG(("flush_path: failed to read file status info: " LOG_S ", err: %d",
         aPath, errno));
    return false;
  }
  bool readOnly = !(ss.st_mode & _S_IWRITE);
  if (readOnly && _wchmod(aPath, _S_IREAD | _S_IWRITE) != 0) {
    LOG(("flush_path: failed to make the file writable: " LOG_S ", err: %d",
         aPath, errno));
    return false;
  }

  bool flushed = false;
  FILE* file = _wfopen(aPath, L"r+b");
  if (!file) {
    LOG(("flush_path: failed to open the file: " LOG_S ", err: %d", aPath,
         errno));
  } else {
    flushed = flush_file(file, aPath, aKind);
    if (fclose(file) != 0 && flushed) {
      LOG(("flush_path: failed to close the file: " LOG_S ", err: %d", aPath,
           errno));
      flushed = false;
    }
  }

  if (readOnly && _wchmod(aPath, _S_IREAD) != 0) {
    LOG(("flush_path: failed to make the file read-only again: " LOG_S
         ", err: %d",
         aPath, errno));
    flushed = false;
  }
  return flushed;
}
#endif
