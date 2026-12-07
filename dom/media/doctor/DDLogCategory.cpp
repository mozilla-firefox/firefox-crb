/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "DDLogCategory.h"

#include "mozilla/ConstantStringTable.h"

namespace mozilla {

const char* ToShortString(DDLogCategory aCategory) {
  static const char kDDLogCategoryShortStrings[] =
      "con\0"
      "dcn\0"
      "des\0"
      "lnk\0"
      "ulk\0"
      "prp\0"
      "evt\0"
      "api\0"
      "log\0"
      "mze\0"
      "mzw\0"
      "mzi\0"
      "mzd\0"
      "mzv\0";
  MOZ_ASSERT(4 * static_cast<size_t>(aCategory) <
             std::size(kDDLogCategoryShortStrings));
  return &kDDLogCategoryShortStrings[static_cast<size_t>(aCategory) * 4];
}

const char* ToLongString(DDLogCategory aCategory) {
  static constexpr ConstantStringTable kDDLogCategoryLongStrings = mozilla::StringLiterals<
      "Construction",
      "Derived Construction",
      "Destruction",
      "Link",
      "Unlink",
      "Property",
      "Event",
      "API",
      "Log",
      "MozLog-Error",
      "MozLog-Warning",
      "MozLog-Info",
      "MozLog-Debug",
      "MozLog-Verbose"
        >{};
  return kDDLogCategoryLongStrings[static_cast<size_t>(aCategory)];
}

}  // namespace mozilla
