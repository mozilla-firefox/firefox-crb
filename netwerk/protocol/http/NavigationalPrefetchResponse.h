/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_NavigationalPrefetchResponse_h
#define mozilla_net_NavigationalPrefetchResponse_h

#include <memory>

#include "mozilla/net/DNS.h"
#include "nsCOMPtr.h"
#include "nsILoadInfo.h"
#include "nsISupportsImpl.h"

class nsIChannel;
class nsIInputStream;
class nsIInterceptedBodyCallback;
class nsITransportSecurityInfo;
class nsIURI;

namespace mozilla::net {

class nsHttpResponseHead;

// The response of a speculation rules prefetch whose body is still arriving,
// for the navigation that the prefetch was activated for. nsHttpChannel serves
// it in place of a fetch; see nsHttpChannel::SetNavigationalPrefetchResponse.
class NavigationalPrefetchResponse final {
 public:
  NS_INLINE_DECL_REFCOUNTING(NavigationalPrefetchResponse)

  // aChannel is the prefetch's channel once it has a response head, and aBody
  // a stream of the body as its listener receives it. aBodyCallback is told
  // when the navigation is done with aBody.
  // Returns null if aChannel has no HTTP response.
  static already_AddRefed<NavigationalPrefetchResponse> Create(
      nsIChannel* aChannel, bool aRedirected, nsIInputStream* aBody,
      nsIInterceptedBodyCallback* aBodyCallback);

 private:
  friend class nsHttpChannel;

  NavigationalPrefetchResponse();
  ~NavigationalPrefetchResponse();

  // Whether the navigation's channel for aURI serves this response: any
  // channel if the prefetch was not redirected, else the one for mURI.
  bool IsServedByChannelFor(nsIURI* aURI) const;
  // Whether this response stays with a navigation across a redirect.
  bool FollowsRedirect(uint32_t aRedirectFlags) const;

  nsCOMPtr<nsIURI> mURI;
  bool mRedirected = false;
  std::unique_ptr<nsHttpResponseHead> mHead;
  nsCOMPtr<nsITransportSecurityInfo> mSecurityInfo;
  // Where the prefetch's channel got the response from.
  NetAddr mSelfAddr;
  NetAddr mPeerAddr;
  nsILoadInfo::IPAddressSpace mIPAddressSpace =
      nsILoadInfo::IPAddressSpace::Unknown;
  nsCOMPtr<nsIInputStream> mBody;
  nsCOMPtr<nsIInterceptedBodyCallback> mBodyCallback;
};

}  // namespace mozilla::net

#endif  // mozilla_net_NavigationalPrefetchResponse_h
