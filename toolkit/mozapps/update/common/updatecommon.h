/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef UPDATECOMMON_H
#define UPDATECOMMON_H

#include "updatedefines.h"
#include <stdio.h>
#include <time.h>
#include "mozilla/Attributes.h"

class UpdateLog {
 public:
  static UpdateLog& GetPrimaryLog() {
    static UpdateLog primaryLog;
    return primaryLog;
  }

  void Init(NS_tchar* logFilePath);
  void Finish();
  void Flush();
  void Printf(const char* fmt, ...) MOZ_FORMAT_PRINTF(2, 3);
  void WarnPrintf(const char* fmt, ...) MOZ_FORMAT_PRINTF(2, 3);

  ~UpdateLog() { Finish(); }

 protected:
  UpdateLog() = default;
  void PrintTimestampPrefix();

  FILE* logFP = nullptr;
  NS_tchar mDstFilePath[MAXPATHLEN];
};

bool IsValidFullPath(NS_tchar* fullPath);
bool IsProgramFilesPath(NS_tchar* fullPath);
FILE* CreateAndOpenFile(NS_tchar* logFilePath, bool binary);
void LogToOS(const NS_tchar* message);
bool EnvHasValue(const char* name);

enum class FlushResult {
  Flushed,
  // The file system does not support flushing this file. There is nothing more
  // that we can do to make its contents durable.
  Unsupported,
  Failed,
};

/**
 * Flushes the CRT buffers of aFile, then asks the OS to write the file's data
 * and metadata through to the storage device.
 *
 * @param aFile  A file opened for writing.
 * @param aError Set when the result is not FlushResult::Flushed: to errno, or
 *               on Windows to GetLastError() if fflush succeeded.
 */
FlushResult FlushFileToDisk(FILE* aFile, int& aError);

#ifndef XP_WIN
/**
 * Asks the OS to write the entries of the directory at aPath through to the
 * storage device, which makes the files created, renamed or removed in it
 * durable.
 *
 * @param aDriveCache Whether to also flush the drive's write cache on macOS.
 *                    That flush is device-wide, so it can be skipped for all
 *                    but the last of several directories on the same device.
 * @param aError      Set to errno when the result is not FlushResult::Flushed.
 */
FlushResult FlushDirectoryToDisk(const char* aPath, bool aDriveCache,
                                 int& aError);
#endif

#define LOG_WARN(args) UpdateLog::GetPrimaryLog().WarnPrintf args
#define LOG(args) UpdateLog::GetPrimaryLog().Printf args
#define LogInit(FILEPATH_) UpdateLog::GetPrimaryLog().Init(FILEPATH_)
#define LogFinish() UpdateLog::GetPrimaryLog().Finish()
#define LogFlush() UpdateLog::GetPrimaryLog().Flush()

#endif
