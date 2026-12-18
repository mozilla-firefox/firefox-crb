/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#include <algorithm>

#include "FuzzingInterface.h"
#include "mozilla/TextUtils.h"
#include "mozilla/net/EarlyHintsService.h"
#include "nsString.h"

using namespace mozilla::net;

static int FuzzingRunDocumentHints(const uint8_t* aData, size_t aSize) {
  if (!aSize) {
    return 0;
  }
  // The first byte picks the response's charset and how many hints a 103
  // response already gave.
  static const nsLiteralCString kCharsets[] = {""_ns, "utf-8"_ns,
                                               "windows-1252"_ns, "utf-16"_ns};
  nsTArray<PreloadHint> hints;
  size_t existing = (aData[0] >> 2) % 17;
  hints.SetLength(existing);
  (void)EarlyHintsService::ScanDocumentHead(
      nsDependentCSubstring(reinterpret_cast<const char*>(aData + 1),
                            aSize - 1),
      kCharsets[aData[0] & 3], hints);
  MOZ_RELEASE_ASSERT(hints.Length() <= std::max<size_t>(existing, 16));
  for (size_t i = existing; i < hints.Length(); i++) {
    MOZ_RELEASE_ASSERT(mozilla::IsAscii(hints[i].mLink.mHref));
  }
  return 0;
}

MOZ_FUZZING_INTERFACE_RAW(nullptr, FuzzingRunDocumentHints, DocumentHints);
