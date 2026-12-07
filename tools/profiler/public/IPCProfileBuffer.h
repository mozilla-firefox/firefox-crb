/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef IPCProfileBuffer_h
#define IPCProfileBuffer_h

#include "chrome/common/ipc_message_utils.h"
#include "mozilla/Maybe.h"
#include "mozilla/ipc/BigBuffer.h"
#include "nsDebug.h"

namespace mozilla {

// The profile JSON of a child process. Empty if it couldn't be mapped.
struct IPCProfileBuffer {
  mozilla::ipc::BigBuffer mBuffer;
};

}  // namespace mozilla

namespace IPC {

template <>
struct ParamTraits<mozilla::IPCProfileBuffer> {
  using paramType = mozilla::IPCProfileBuffer;

  static void Write(MessageWriter* aWriter, paramType&& aParam) {
    WriteParam(aWriter, std::move(aParam.mBuffer));
  }

  static bool Read(MessageReader* aReader, paramType* aResult) {
    mozilla::Maybe<mozilla::ipc::BigBuffer> buffer;
    if (!ReadBigBufferAllowingMapFailure(aReader, &buffer)) {
      return false;
    }
    NS_WARNING_ASSERTION(buffer, "Couldn't map the profile of a child process");
    aResult->mBuffer = buffer ? std::move(*buffer) : mozilla::ipc::BigBuffer();
    return true;
  }
};

}  // namespace IPC

#endif  // IPCProfileBuffer_h
