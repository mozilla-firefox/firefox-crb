/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef FLUSHFILE_H
#define FLUSHFILE_H

#include <stdio.h>
#include "updatedefines.h"

/**
 * What a flushed file holds. Tests make the flush of a file fail with
 * MOZ_TEST_FLUSH_FAIL for UpdateOutput, and with MOZ_TEST_COPY_FLUSH_FAIL for
 * Copy, since the staging copy of a file and the update's output for it share
 * a path.
 */
enum class FlushKind {
  // A file whose contents the update writes.
  UpdateOutput,
  // A copy of an existing file, such as the staging copy of the installation.
  Copy,
};

/**
 * Flushes aFile through to the storage device with FlushFileToDisk, and logs
 * failures. A file system that does not support flushing counts as success.
 *
 * @param aFile A file opened for writing.
 * @param aPath The path of aFile, for logging and test fault injection.
 * @param aKind What aFile holds, for test fault injection.
 * @return false if the contents of aFile may not be durable.
 */
[[nodiscard]] bool flush_file(FILE* aFile, const NS_tchar* aPath,
                              FlushKind aKind = FlushKind::UpdateOutput);

#ifdef XP_WIN
/**
 * Like flush_file, for a file that was written by an API that does not give us
 * a handle to it, such as CopyFileW. Read-only files are flushed too.
 */
[[nodiscard]] bool flush_path(const NS_tchar* aPath, FlushKind aKind);
#endif

/**
 * Syncs the directory at aPath through to the storage device, which makes the
 * files created, renamed or removed in it durable. NTFS journals these changes,
 * so this does nothing on Windows, except when a test makes it fail with
 * MOZ_TEST_DIR_SYNC_FAIL. A file system that does not support syncing
 * directories counts as success.
 *
 * @return false if the entries of aPath may not be durable.
 */
[[nodiscard]] bool sync_dir(const NS_tchar* aPath);

/**
 * Like sync_dir, for aPath and every directory below it.
 */
[[nodiscard]] bool sync_dir_tree(const NS_tchar* aPath);

#endif
