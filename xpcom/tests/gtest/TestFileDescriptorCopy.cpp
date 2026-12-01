/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <errno.h>
#include <fcntl.h>
#include <unistd.h>

#include <string>
#include <tuple>
#include <vector>

#include "gtest/gtest.h"
#include "mozilla/FileDescriptorCopy.h"
#include "mozilla/gtest/MozAssertions.h"
#include "nsCOMPtr.h"
#include "nsDirectoryServiceDefs.h"
#include "nsDirectoryServiceUtils.h"
#include "nsIFile.h"
#include "nsString.h"

using namespace mozilla;

namespace {

using CopyFunction = nsresult (*)(int, int);

struct CopyFunctionParam {
  const char* mName;
  CopyFunction mFunction;
};

// Where test files are created. The temporary directory is often tmpfs on
// Linux, while the working directory of the gtest harness
// (<objdir>/_tests/gtest under mach, the extracted test package on CI) is
// usually on a disk-backed file system, which may support reflinks. Each test
// only writes in a new subdirectory, which is removed afterwards.
enum class Location { TempDir, WorkingDir };

const char* LocationName(Location aLocation) {
  return aLocation == Location::TempDir ? "TempDir" : "WorkingDir";
}

// Gtests run on Android devices, where the working directory isn't writable.
const Location kLocations[] = {
    Location::TempDir,
#ifndef MOZ_WIDGET_ANDROID
    Location::WorkingDir,
#endif
};

class FileDescriptorCopyFixture : public ::testing::Test {
 protected:
  void TearDown() override {
    for (int fd : mFds) {
      close(fd);
    }
    for (nsIFile* dir : mDirs) {
      if (dir) {
        dir->Remove(/* aRecursive = */ true);
      }
    }
  }

  // Returns the directory of this test in aLocation, or null on failure.
  nsIFile* Directory(Location aLocation) {
    nsCOMPtr<nsIFile>& dir = mDirs[static_cast<size_t>(aLocation)];
    if (!dir) {
      nsCOMPtr<nsIFile> newDir;
      if (NS_FAILED(NS_GetSpecialDirectory(aLocation == Location::TempDir
                                               ? NS_OS_TEMP_DIR
                                               : NS_OS_CURRENT_WORKING_DIR,
                                           getter_AddRefs(newDir))) ||
          NS_FAILED(newDir->AppendNative("TestFileDescriptorCopy"_ns)) ||
          NS_FAILED(newDir->CreateUnique(nsIFile::DIRECTORY_TYPE, 0700))) {
        return nullptr;
      }
      dir = newDir;
    }
    return dir;
  }

  // Creates a new file in aLocation that contains aContents. Returns its path,
  // or an empty string on failure.
  nsCString CreateTestFile(Location aLocation,
                           const std::string& aContents = {}) {
    nsIFile* dir = Directory(aLocation);
    nsCOMPtr<nsIFile> file;
    nsCString path;
    if (!dir || NS_FAILED(dir->Clone(getter_AddRefs(file))) ||
        NS_FAILED(file->AppendNative("file"_ns)) ||
        NS_FAILED(file->CreateUnique(nsIFile::NORMAL_FILE_TYPE, 0600)) ||
        NS_FAILED(file->GetNativePath(path))) {
      ADD_FAILURE() << "Could not create a file in " << LocationName(aLocation);
      return {};
    }

    int fd = open(path.get(), O_WRONLY | O_CLOEXEC);
    bool written = fd >= 0 && WriteAll(fd, aContents);
    if (fd >= 0 && close(fd) != 0) {
      written = false;
    }
    if (!written) {
      ADD_FAILURE() << "Could not write " << path.get();
      return {};
    }
    return path;
  }

  static bool WriteAll(int aFd, const std::string& aData) {
    size_t written = 0;
    while (written < aData.size()) {
      ssize_t n = write(aFd, aData.data() + written, aData.size() - written);
      if (n < 0 && errno == EINTR) {
        continue;
      }
      if (n <= 0) {
        return false;
      }
      written += n;
    }
    return true;
  }

  // Opens aPath until the end of the test. Returns -1 on failure.
  int Open(const nsCString& aPath, int aFlags) {
    int fd = open(aPath.get(), aFlags | O_CLOEXEC);
    EXPECT_GE(fd, 0) << "Could not open " << aPath.get();
    if (fd >= 0) {
      mFds.push_back(fd);
    }
    return fd;
  }

  // Reads the contents of aPath through a new descriptor.
  static std::string ReadContents(const nsCString& aPath) {
    std::string data;
    int fd = open(aPath.get(), O_RDONLY | O_CLOEXEC);
    EXPECT_GE(fd, 0) << "Could not open " << aPath.get();
    if (fd < 0) {
      return data;
    }
    char buf[4096];
    for (;;) {
      ssize_t n = read(fd, buf, sizeof(buf));
      if (n < 0 && errno == EINTR) {
        continue;
      }
      EXPECT_GE(n, 0) << "Could not read " << aPath.get();
      if (n <= 0) {
        break;
      }
      data.append(buf, n);
    }
    close(fd);
    return data;
  }

  // Data that isn't a multiple of the buffer size, with a pattern that makes
  // reordered or repeated chunks visible.
  static std::string MakeLargeData() {
    std::string data(1024 * 1024 + 123, '\0');
    for (size_t i = 0; i < data.size(); ++i) {
      data[i] = static_cast<char>((i * 7 + i / 4096) & 0xff);
    }
    return data;
  }

  nsCOMPtr<nsIFile> mDirs[2];
  std::vector<int> mFds;
};

class FileDescriptorCopyTest
    : public FileDescriptorCopyFixture,
      public ::testing::WithParamInterface<
          std::tuple<CopyFunctionParam, Location, Location>> {
 protected:
  nsresult Copy(int aSrcFd, int aDstFd) {
    return std::get<0>(GetParam()).mFunction(aSrcFd, aDstFd);
  }
  nsCString CreateSrcFile(const std::string& aContents = {}) {
    return CreateTestFile(std::get<1>(GetParam()), aContents);
  }
  nsCString CreateDstFile(const std::string& aContents = {}) {
    return CreateTestFile(std::get<2>(GetParam()), aContents);
  }

  // Copies aSrcPath to aDstPath through descriptors with the minimal access.
  nsresult CopyPaths(const nsCString& aSrcPath, const nsCString& aDstPath) {
    int src = Open(aSrcPath, O_RDONLY);
    int dst = Open(aDstPath, O_WRONLY);
    if (src < 0 || dst < 0) {
      return NS_ERROR_FAILURE;
    }
    return Copy(src, dst);
  }
};

TEST_P(FileDescriptorCopyTest, EmptyFile) {
  nsCString srcPath = CreateSrcFile();
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());

  ASSERT_NS_SUCCEEDED(CopyPaths(srcPath, dstPath));
  EXPECT_EQ(ReadContents(dstPath), "");
}

TEST_P(FileDescriptorCopyTest, SmallFile) {
  nsCString srcPath = CreateSrcFile("Hello, world!");
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());

  ASSERT_NS_SUCCEEDED(CopyPaths(srcPath, dstPath));
  EXPECT_EQ(ReadContents(dstPath), "Hello, world!");
}

TEST_P(FileDescriptorCopyTest, LargeFile) {
  std::string data = MakeLargeData();
  nsCString srcPath = CreateSrcFile(data);
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());

  ASSERT_NS_SUCCEEDED(CopyPaths(srcPath, dstPath));
  EXPECT_TRUE(ReadContents(dstPath) == data)
      << "The copy should match the source";
  EXPECT_TRUE(ReadContents(srcPath) == data)
      << "The source should be unchanged";
}

// The same descriptor can be copied again once it is rewound, which is needed
// to retry.
TEST_P(FileDescriptorCopyTest, SameSourceTwice) {
  std::string data = MakeLargeData();
  nsCString srcPath = CreateSrcFile(data);
  nsCString dstPath1 = CreateDstFile();
  nsCString dstPath2 = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath1.IsEmpty());
  ASSERT_FALSE(dstPath2.IsEmpty());
  int src = Open(srcPath, O_RDONLY);
  int dst1 = Open(dstPath1, O_WRONLY);
  int dst2 = Open(dstPath2, O_WRONLY);
  ASSERT_GE(src, 0);
  ASSERT_GE(dst1, 0);
  ASSERT_GE(dst2, 0);

  ASSERT_NS_SUCCEEDED(Copy(src, dst1));
  ASSERT_EQ(lseek(src, 0, SEEK_SET), 0);
  ASSERT_NS_SUCCEEDED(Copy(src, dst2));
  EXPECT_TRUE(ReadContents(dstPath1) == data) << "The first copy should match";
  EXPECT_TRUE(ReadContents(dstPath2) == data) << "The second copy should match";
}

// A file that no longer has a name can still be copied through its descriptor.
TEST_P(FileDescriptorCopyTest, UnlinkedSource) {
  std::string data = MakeLargeData();
  nsCString srcPath = CreateSrcFile(data);
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());
  int src = Open(srcPath, O_RDONLY);
  int dst = Open(dstPath, O_WRONLY);
  ASSERT_GE(src, 0);
  ASSERT_GE(dst, 0);
  ASSERT_EQ(unlink(srcPath.get()), 0);

  ASSERT_NS_SUCCEEDED(Copy(src, dst));
  EXPECT_TRUE(ReadContents(dstPath) == data)
      << "The copy should match the source";
}

TEST_P(FileDescriptorCopyTest, UnwritableDestination) {
  nsCString srcPath = CreateSrcFile("data");
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());
  int src = Open(srcPath, O_RDONLY);
  int dst = Open(dstPath, O_RDONLY);
  ASSERT_GE(src, 0);
  ASSERT_GE(dst, 0);

  EXPECT_NS_FAILED(Copy(src, dst));
}

TEST_P(FileDescriptorCopyTest, UnreadableSource) {
  nsCString srcPath = CreateSrcFile("data");
  nsCString dstPath = CreateDstFile();
  ASSERT_FALSE(srcPath.IsEmpty());
  ASSERT_FALSE(dstPath.IsEmpty());
  int src = Open(srcPath, O_WRONLY);
  int dst = Open(dstPath, O_WRONLY);
  ASSERT_GE(src, 0);
  ASSERT_GE(dst, 0);

  EXPECT_NS_FAILED(Copy(src, dst));
}

INSTANTIATE_TEST_SUITE_P(
    CopyFunctions, FileDescriptorCopyTest,
    ::testing::Combine(
        ::testing::Values(
            CopyFunctionParam{"Default", &CopyFileDescriptorContents},
            CopyFunctionParam{
                "ReadWrite",
                &mozilla::detail::CopyFileDescriptorContentsWithReadWrite}),
        ::testing::ValuesIn(kLocations), ::testing::ValuesIn(kLocations)),
    [](const ::testing::TestParamInfo<FileDescriptorCopyTest::ParamType>&
           aInfo) {
      return std::string(std::get<0>(aInfo.param).mName) + "_" +
             LocationName(std::get<1>(aInfo.param)) + "To" +
             LocationName(std::get<2>(aInfo.param));
    });

}  // namespace
