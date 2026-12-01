/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/TextEncoder.h"

#include <algorithm>

#include "js/Exception.h"
#include "js/RootingAPI.h"
#include "js/SharedArrayBuffer.h"
#include "js/String.h"
#include "mozilla/ErrorResult.h"
#include "nsReadableUtils.h"

namespace mozilla::dom {

void TextEncoder::Encode(JSContext* aCx, JS::Handle<JSObject*> aObj,
                         const nsACString& aUtf8String,
                         JS::MutableHandle<JSObject*> aRetval,
                         ErrorResult& aRv) {
  JSAutoRealm ar(aCx, aObj);
  JSObject* outView = Uint8Array::Create(aCx, aUtf8String, aRv);
  if (aRv.Failed()) {
    return;
  }

  aRetval.set(outView);
}

void TextEncoder::EncodeInto(JSContext* aCx, JS::Handle<JSString*> aSrc,
                             const Uint8Array& aDst,
                             TextEncoderEncodeIntoResult& aResult,
                             OOMReporter& aError) {
  if (JS::IsArrayBufferViewShared(aDst.Obj())) {
    EncodeIntoShared(aCx, aSrc, aDst, aResult, aError);
    return;
  }
  DebugOnly<size_t> dstLength = 0;
  auto maybe = aDst.ProcessData(
      [&](const Span<uint8_t>& aData, JS::AutoCheckCannotGC&&) {
        dstLength = aData.Length();
        return JS_EncodeStringToUTF8BufferPartial(aCx, aSrc,
                                                  AsWritableChars(aData));
      });
  if (!maybe) {
    aError.ReportOOM();
    return;
  }
  size_t read;
  size_t written;
  std::tie(read, written) = *maybe;
  MOZ_ASSERT(written <= dstLength);
  aResult.mRead.Construct() = read;
  aResult.mWritten.Construct() = written;
}

void TextEncoder::EncodeIntoShared(JSContext* aCx, JS::Handle<JSString*> aSrc,
                                   const Uint8Array& aDst,
                                   TextEncoderEncodeIntoResult& aResult,
                                   OOMReporter& aError) {
  static constexpr size_t kIntermediateBufferSize = 1024;

  JS::Rooted<JSString*> remaining(aCx, aSrc);
  size_t srcLength = JS_GetStringLength(aSrc);
  size_t read = 0;
  size_t written = 0;
  for (;;) {
    auto maybe = aDst.ProcessData(
        [&](const Span<uint8_t>& aData,
            JS::AutoCheckCannotGC&&) -> Maybe<std::tuple<size_t, size_t>> {
          MOZ_ASSERT(written <= aData.Length());
          // Shared memory may be accessed concurrently, so the output is
          // produced into this buffer and then copied.
          char intermediate[kIntermediateBufferSize];
          Span<char> dst(intermediate, std::min(sizeof(intermediate),
                                                aData.Length() - written));
          auto result = JS_EncodeStringToUTF8BufferPartial(aCx, remaining, dst);
          if (result) {
            JS::MemcpySafeWhenRacy(aData.Elements() + written, intermediate,
                                   std::get<1>(*result));
          }
          return result;
        });
    if (!maybe) {
      aError.ReportOOM();
      return;
    }
    auto [chunkRead, chunkWritten] = *maybe;
    read += chunkRead;
    written += chunkWritten;
    if (!chunkRead || read == srcLength) {
      break;
    }
    remaining = JS_NewDependentString(aCx, aSrc, read, srcLength - read);
    if (!remaining) {
      JS_ClearPendingException(aCx);
      aError.ReportOOM();
      return;
    }
  }
  aResult.mRead.Construct() = read;
  aResult.mWritten.Construct() = written;
}

void TextEncoder::GetEncoding(nsACString& aEncoding) {
  aEncoding.AssignLiteral("utf-8");
}

}  // namespace mozilla::dom
