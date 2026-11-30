/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_PrefetchFetchClaim_h
#define mozilla_dom_PrefetchFetchClaim_h

#include <cstdint>

#include "mozilla/RefPtr.h"
#include "nsISupportsImpl.h"

namespace mozilla::dom {

class PrefetchRecordParent;

// A navigation that is served from a prefetch whose body is still arriving
// holds one of these until it has finished reading. While a claim is held,
// the fetch is not canceled and the prefetch body size limit is not applied
// to it; either would truncate the navigation's response.
class PrefetchFetchClaim final {
 public:
  NS_INLINE_DECL_REFCOUNTING(PrefetchFetchClaim)

  // Called once the holder has finished reading the response from the cache,
  // with the number of bytes it read. Returns true if that is the whole
  // response: the fetch finished successfully and received that many bytes.
  bool ReadWholeResponse(uint64_t aBytesRead) const;

 private:
  friend class PrefetchRecordParent;
  explicit PrefetchFetchClaim(PrefetchRecordParent* aRecord);
  ~PrefetchFetchClaim();

  RefPtr<PrefetchRecordParent> mRecord;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_PrefetchFetchClaim_h
