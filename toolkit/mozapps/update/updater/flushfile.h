/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef FLUSHFILE_H
#define FLUSHFILE_H

#include <stdio.h>
#include "updatedefines.h"

/**
 * Flushes aFile through to the storage device with FlushFileToDisk, and logs
 * failures. A file system that does not support flushing counts as success.
 *
 * @param aFile A file opened for writing.
 * @param aPath The path of aFile, for logging and test fault injection.
 * @return false if the contents of aFile may not be durable.
 */
[[nodiscard]] bool flush_file(FILE* aFile, const NS_tchar* aPath);

#endif
