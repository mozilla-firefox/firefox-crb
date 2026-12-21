/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_ipdltest_TestReadError_h
#define mozilla_ipdltest_TestReadError_h

#include "chrome/common/ipc_message_utils.h"

namespace mozilla::_ipdltest {

// A value whose deserialization reports a recoverable out-of-memory error if
// mFailOnRead is set.
struct ReadErrorValue {
  uint32_t mValue = 0;
  bool mFailOnRead = false;
};

}  // namespace mozilla::_ipdltest

namespace IPC {

template <>
struct ParamTraits<mozilla::_ipdltest::ReadErrorValue> {
  using paramType = mozilla::_ipdltest::ReadErrorValue;

  static void Write(MessageWriter* aWriter, const paramType& aParam) {
    WriteParam(aWriter, aParam.mValue);
    WriteParam(aWriter, aParam.mFailOnRead);
  }

  static bool Read(MessageReader* aReader, paramType* aResult) {
    if (!ReadParam(aReader, &aResult->mValue) ||
        !ReadParam(aReader, &aResult->mFailOnRead)) {
      return false;
    }
    if (aResult->mFailOnRead) {
      if (!aReader->ReportRecoverableError(ReadError::OutOfMemory)) {
        aReader->FatalError("ReadErrorValue failed to read");
      }
      return false;
    }
    return true;
  }
};

}  // namespace IPC

#endif  // mozilla_ipdltest_TestReadError_h
