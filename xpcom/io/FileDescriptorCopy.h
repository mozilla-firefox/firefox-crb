/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef XPCOM_IO_FILEDESCRIPTORCOPY_H_
#define XPCOM_IO_FILEDESCRIPTORCOPY_H_

#include "nsError.h"

namespace mozilla {

/**
 * Copies the whole contents of the regular file aSrcFd to the regular file
 * aDstFd. aSrcFd must be readable and at offset 0, and aDstFd must be
 * writable, empty and at offset 0.
 *
 * In the parent process, this uses native functions that avoid copying the
 * data through user space (copy_file_range on Linux, sendfile on Android,
 * fcopyfile on macOS), and falls back to reading and writing if they fail.
 * Content process sandboxes don't allow those functions, so only reading and
 * writing is used there.
 *
 * The file offsets of both descriptors are unspecified afterwards.
 */
nsresult CopyFileDescriptorContents(int aSrcFd, int aDstFd);

namespace detail {

/**
 * Like |CopyFileDescriptorContents|, but only uses its fallback of reading
 * and writing. Exposed for tests.
 */
nsresult CopyFileDescriptorContentsWithReadWrite(int aSrcFd, int aDstFd);

}  // namespace detail

}  // namespace mozilla

#endif  // XPCOM_IO_FILEDESCRIPTORCOPY_H_
