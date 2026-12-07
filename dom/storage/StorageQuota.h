/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_StorageQuota_h
#define mozilla_dom_StorageQuota_h

#include <cstdint>

#include "mozilla/StaticPrefs_dom.h"

namespace mozilla::dom {

inline uint32_t GetStorageOriginQuota() {
  return StaticPrefs::dom_storage_default_quota() * 1024;  // pref is in kBs
}

}  // namespace mozilla::dom

#endif  // mozilla_dom_StorageQuota_h
