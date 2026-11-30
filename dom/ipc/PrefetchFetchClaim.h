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

// Held by a navigation channel while it reads the response of the prefetch
// record that activated it as the record's fetch delivers it. A claimed fetch
// is neither canceled nor held to the body cap, which would truncate the
// navigation's response.
class PrefetchFetchClaim final {
 public:
  NS_INLINE_DECL_REFCOUNTING(PrefetchFetchClaim)

  // Whether the aBytesRead bytes the claimant read from the cache are the
  // whole response: the fetch succeeded and stored no less than it received.
  bool ReadWholeResponse(uint64_t aBytesRead) const;

 private:
  friend class PrefetchRecordParent;
  explicit PrefetchFetchClaim(PrefetchRecordParent* aRecord);
  ~PrefetchFetchClaim();

  RefPtr<PrefetchRecordParent> mRecord;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_PrefetchFetchClaim_h
