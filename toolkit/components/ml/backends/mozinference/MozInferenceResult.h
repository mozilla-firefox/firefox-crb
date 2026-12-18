/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef MozInferenceResult_h_
#define MozInferenceResult_h_

#include <optional>
#include <stdio.h>
#include <type_traits>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Attributes.h"
#include "mozilla/Result.h"

namespace mozilla::mozinference {

// What a llama.cpp call threw. The message is truncated to 255 bytes, and
// stored inline: libmozinference cannot build an nsCString.
struct MozInferenceError {
  MozInferenceError() = default;
  explicit MozInferenceError(const char* aMessage) {
    snprintf(mMessage, sizeof(mMessage), "%s", aMessage);
  }

  char mMessage[256];
};

// Mirrors mozilla::Result, which cannot hold pointers to llama.cpp's opaque
// types: it needs their alignment.
template <typename T>
class [[nodiscard]] MozInferenceResult {
 public:
  MOZ_IMPLICIT MozInferenceResult(T aValue) : mValue(std::move(aValue)) {}
  MOZ_IMPLICIT MozInferenceResult(const MozInferenceError& aError)
      : mError(aError) {}

  bool isOk() const { return mValue.has_value(); }
  bool isErr() const { return !isOk(); }

  const T& inspect() const {
    MOZ_RELEASE_ASSERT(isOk());
    return *mValue;
  }
  T unwrap() {
    MOZ_RELEASE_ASSERT(isOk());
    return std::move(*mValue);
  }
  T unwrapOr(T aValue) { return isOk() ? unwrap() : std::move(aValue); }

  const MozInferenceError& inspectErr() const {
    MOZ_RELEASE_ASSERT(isErr());
    return mError;
  }

 private:
  std::optional<T> mValue;
  MozInferenceError mError;
};

template <typename Ret>
using MozInferenceResultFor =
    MozInferenceResult<std::conditional_t<std::is_void_v<Ret>, Ok, Ret>>;

}  // namespace mozilla::mozinference

#endif
