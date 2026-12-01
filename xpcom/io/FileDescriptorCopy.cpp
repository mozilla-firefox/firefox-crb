/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/FileDescriptorCopy.h"

#include <errno.h>
#include <stdio.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>

#include <algorithm>

#include "nsLocalFile.h"
#include "nsXULAppAPI.h"

#if defined(XP_DARWIN)
// For macOS and iOS, use copyfile:
// https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man3/copyfile.3.html
#  include <copyfile.h>
#elif defined(MOZ_WIDGET_ANDROID)
// For Android, use sendfile, which avoids memory copies between the kernel and
// the userspace. The app seccomp filter of Android versions before 14 doesn't
// allow copy_file_range, and kills the process instead of failing.
#  include <sys/sendfile.h>
#elif defined(XP_LINUX)
// For Linux, use copy_file_range, which offloads the copy to network file
// systems that support it, shares the data blocks of the source on file systems
// with reflinks (Btrfs, XFS), and otherwise copies within the kernel. It is
// called through syscall() because glibc only has a wrapper since 2.27, and the
// x86 sysroots predate its syscall number. Kernels before 4.5 don't have it,
// and use the read/write fallback.
#  include <sys/syscall.h>
#  ifndef SYS_copy_file_range
#    if defined(__x86_64__) && !defined(__ILP32__)
#      define SYS_copy_file_range 326
#    elif defined(__i386__)
#      define SYS_copy_file_range 377
#    endif
#  endif
#endif

namespace mozilla {

namespace {

#ifdef XP_DARWIN
nsresult CopyFastDarwin(int aSrcFd, int aDstFd) {
  return fcopyfile(aSrcFd, aDstFd, nullptr, COPYFILE_DATA) == 0
             ? NS_OK
             : NSRESULT_FOR_ERRNO();
}
#endif  // XP_DARWIN

#ifdef XP_LINUX
// Both offsets are moved by the amount of data copied, so after a failure the
// rest can be copied from where they are.
nsresult CopyFastLinux(int aSrcFd, int aDstFd) {
#  if defined(MOZ_WIDGET_ANDROID) || defined(SYS_copy_file_range)
  // sendfile() does not return 0 once the input is fully drained: a further
  // call instead fails with EINVAL. So track the number of bytes written, and
  // treat copying nothing before the end as a failure.
  struct stat srcStat;
  if (fstat(aSrcFd, &srcStat) != 0) {
    return NSRESULT_FOR_ERRNO();
  }
  off_t remaining = srcStat.st_size;
  while (remaining > 0) {
    // Smaller copies keep the end offsets far from overflowing.
    size_t count = std::min<off_t>(remaining, off_t(1) << 30);
#    if defined(SYS_copy_file_range) && !defined(MOZ_WIDGET_ANDROID)
    ssize_t n = syscall(SYS_copy_file_range, aSrcFd, nullptr, aDstFd, nullptr,
                        count, 0u);
#    else
    ssize_t n = sendfile(aDstFd, aSrcFd, nullptr, count);
#    endif
    if (n > 0) {
      remaining -= n;
    } else if (!(n < 0 && errno == EINTR)) {
      return n < 0 ? NSRESULT_FOR_ERRNO() : NS_ERROR_FILE_COPY_OR_MOVE_FAILED;
    }
  }
  return NS_OK;
#  else
  return NS_ERROR_NOT_IMPLEMENTED;
#  endif
}
#endif  // XP_LINUX

// Returns NS_OK in case of success, an NS_ERROR otherwise, which could indicate
// that either there is no native fast copy implementation for this platform,
// or, if there is one, that it failed. In that case, aNeedsReset is set to
// whether the offsets and the destination must be reset before copying with
// reading and writing.
nsresult CopyFast(int aSrcFd, int aDstFd, bool& aNeedsReset) {
  nsresult result = NS_ERROR_FAILURE;
  aNeedsReset = false;
#if defined(XP_LINUX) || defined(XP_DARWIN)
  // Only attempt in the parent process. Content-process sandboxes prohibit
  // these calls and crash rather than returning an error:
  // - Linux: copy_file_range is in the seccomp-bpf
  //   allowlist; an unrecognised syscall triggers SIGSYS
  //   (security/sandbox/linux/SandboxFilter.cpp, InvalidSyscall).
  // - macOS: fcopyfile is not allowed by Seatbelt; violations abort the
  //   process (security/sandbox/mac/SandboxPolicyContent.h).
  if (XRE_IsParentProcess()) [[likely]] {
#  if defined(XP_LINUX)
    result = CopyFastLinux(aSrcFd, aDstFd);
#  elif defined(XP_DARWIN)
    // fcopyfile doesn't tell how far it got before failing.
    aNeedsReset = true;
    result = CopyFastDarwin(aSrcFd, aDstFd);
#  endif
  }
#endif
  return result;
}

// Moves both offsets back to the beginning and empties the destination, which
// a failed fast copy may have partially written.
nsresult ResetAfterFailedCopy(int aSrcFd, int aDstFd) {
  if (lseek(aSrcFd, 0, SEEK_SET) < 0 || ftruncate(aDstFd, 0) != 0 ||
      lseek(aDstFd, 0, SEEK_SET) < 0) {
    return NSRESULT_FOR_ERRNO();
  }
  return NS_OK;
}

void AssertReadyForCopy(int aSrcFd, int aDstFd) {
#ifdef DEBUG
  MOZ_ASSERT(lseek(aSrcFd, 0, SEEK_CUR) == 0,
             "The source should be at offset 0");
  struct stat dstStat;
  MOZ_ASSERT(lseek(aDstFd, 0, SEEK_CUR) == 0 && fstat(aDstFd, &dstStat) == 0 &&
                 dstStat.st_size == 0,
             "The destination should be empty and at offset 0");
#endif
}

nsresult CopyWithReadWrite(int aSrcFd, int aDstFd) {
  char buf[BUFSIZ];
  for (;;) {
    ssize_t bytesRead = read(aSrcFd, buf, sizeof(buf));
    if (bytesRead < 0) {
      if (errno == EINTR) {
        continue;
      }
      return NSRESULT_FOR_ERRNO();
    }
    if (bytesRead == 0) {
      return NS_OK;
    }
    ssize_t written = 0;
    while (written < bytesRead) {
      ssize_t n = write(aDstFd, buf + written, bytesRead - written);
      if (n < 0) {
        if (errno == EINTR) {
          continue;
        }
        return NSRESULT_FOR_ERRNO();
      }
      if (n == 0) {
        return NS_ERROR_FILE_COPY_OR_MOVE_FAILED;
      }
      written += n;
    }
  }
}

}  // namespace

namespace detail {

nsresult CopyFileDescriptorContentsWithReadWrite(int aSrcFd, int aDstFd) {
  AssertReadyForCopy(aSrcFd, aDstFd);
  return CopyWithReadWrite(aSrcFd, aDstFd);
}

}  // namespace detail

nsresult CopyFileDescriptorContents(int aSrcFd, int aDstFd) {
  AssertReadyForCopy(aSrcFd, aDstFd);
  bool needsReset = false;
  if (NS_SUCCEEDED(CopyFast(aSrcFd, aDstFd, needsReset))) {
    return NS_OK;
  }
  if (needsReset) {
    nsresult rv = ResetAfterFailedCopy(aSrcFd, aDstFd);
    if (NS_FAILED(rv)) {
      return rv;
    }
  }
  return CopyWithReadWrite(aSrcFd, aDstFd);
}

}  // namespace mozilla
