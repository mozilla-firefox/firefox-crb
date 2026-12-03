/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef KeyedUUIDMapper_h
#define KeyedUUIDMapper_h

#include "ScopedNSSTypes.h"
#include "mozilla/Mutex.h"
#include "nsIKeyedUUIDMapper.h"

namespace mozilla {

class KeyedUUIDMapper final : public nsIKeyedUUIDMapper {
 public:
  NS_DECL_THREADSAFE_ISUPPORTS
  NS_DECL_NSIKEYEDUUIDMAPPER

 private:
  ~KeyedUUIDMapper() = default;
  Mutex mLock{"KeyedUUIDMapper"};
  UniquePK11SymKey mSymKey MOZ_GUARDED_BY(mLock);
};

}  // namespace mozilla

#endif  // KeyedUUIDMapper_h
