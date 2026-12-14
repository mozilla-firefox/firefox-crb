/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "flushfile.h"

#include <errno.h>
#include <stdlib.h>
#include <sys/stat.h>
#include "updatecommon.h"

#ifdef TEST_UPDATER
// Returns true if the environment variable aEnvName holds the leaf name of
// aPath, which is how tests ask for flushing a file or directory to fail.
static bool test_fails(const NS_tchar* aEnvName, const NS_tchar* aPath) {
#  ifdef XP_WIN
  const wchar_t* failName = _wgetenv(aEnvName);
#  else
  const char* failName = getenv(aEnvName);
#  endif
  if (!failName || !*failName) {
    return false;
  }
  const NS_tchar* leaf = aPath;
  for (const NS_tchar* c = aPath; *c; ++c) {
    if (*c == NS_T('\\') || *c == NS_T('/')) {
      leaf = c + 1;
    }
  }
  return !NS_tstrcmp(leaf, failName);
}
#endif

bool flush_file(FILE* aFile, const NS_tchar* aPath, FlushKind aKind) {
#ifdef TEST_UPDATER
  if (test_fails(aKind == FlushKind::Copy ? NS_T("MOZ_TEST_COPY_FLUSH_FAIL")
                                          : NS_T("MOZ_TEST_FLUSH_FAIL"),
                 aPath)) {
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

#if !defined(XP_WIN) || defined(TEST_UPDATER)
static bool sync_one_dir(const NS_tchar* aPath,
                         [[maybe_unused]] bool aDriveCache,
                         [[maybe_unused]] bool& aUnsupportedLogged) {
#  ifdef TEST_UPDATER
  if (test_fails(NS_T("MOZ_TEST_DIR_SYNC_FAIL"), aPath)) {
    LOG(("sync_dir: TEST fault injection, pretending the sync failed: " LOG_S,
         aPath));
    return false;
  }
#  endif
#  ifdef XP_WIN
  return true;
#  else
  int error;
  switch (FlushDirectoryToDisk(aPath, aDriveCache, error)) {
    case FlushResult::Flushed:
      return true;
    case FlushResult::Unsupported:
      if (!aUnsupportedLogged) {
        LOG(("sync_dir: syncing is not supported, err: %d, dir: " LOG_S, error,
             aPath));
        aUnsupportedLogged = true;
      }
      return true;
    case FlushResult::Failed:
      break;
  }
  LOG(("sync_dir: failed to sync, err: %d, dir: " LOG_S, error, aPath));
  return false;
#  endif
}

// Syncs the directories below aPath, but not aPath itself.
static bool sync_dirs_below(const NS_tchar* aPath, bool& aUnsupportedLogged) {
  NS_tDIR* dir = NS_topendir(aPath);
  if (!dir) {
    LOG(("sync_dir_tree: failed to open the directory: " LOG_S ", err: %d",
         aPath, errno));
    return false;
  }
  bool synced = true;
  NS_tdirent* entry;
  while (synced && (entry = NS_treaddir(dir)) != nullptr) {
    if (!NS_tstrcmp(entry->d_name, NS_T(".")) ||
        !NS_tstrcmp(entry->d_name, NS_T(".."))) {
      continue;
    }
    NS_tchar childPath[MAXPATHLEN];
    NS_tsnprintf(childPath, sizeof(childPath) / sizeof(childPath[0]),
                 NS_T("%s/%s"), aPath, entry->d_name);
    struct NS_tstat_t ss;
    if (NS_tlstat(childPath, &ss) != 0) {
      LOG(("sync_dir_tree: failed to read file status info: " LOG_S ", err: %d",
           childPath, errno));
      synced = false;
    } else if (S_ISDIR(ss.st_mode)) {
      synced = sync_dirs_below(childPath, aUnsupportedLogged) &&
               sync_one_dir(childPath, false, aUnsupportedLogged);
    }
  }
  NS_tclosedir(dir);
  return synced;
}
#endif

bool sync_dir(const NS_tchar* aPath) {
#if defined(XP_WIN) && !defined(TEST_UPDATER)
  return true;
#else
  bool unsupportedLogged = false;
  return sync_one_dir(aPath, true, unsupportedLogged);
#endif
}

bool sync_dir_tree(const NS_tchar* aPath) {
#if defined(XP_WIN) && !defined(TEST_UPDATER)
  return true;
#else
  bool unsupportedLogged = false;
  return sync_dirs_below(aPath, unsupportedLogged) &&
         sync_one_dir(aPath, true, unsupportedLogged);
#endif
}
