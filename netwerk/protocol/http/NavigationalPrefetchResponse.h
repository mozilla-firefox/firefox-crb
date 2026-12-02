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

  // aChannel is the prefetch's channel, which has received its response head,
  // and aRedirected whether it got there through a redirect. aBody is a stream
  // of the body as the channel's listener receives it. aBodyCallback is told
  // when the navigation is done with aBody; it is released without being told
  // if the navigation never reads aBody.
  // Returns null if aChannel has no HTTP response, or if it removed only
  // some of the response's content encodings: there is then no response head
  // that describes aBody.
  static already_AddRefed<NavigationalPrefetchResponse> Create(
      nsIChannel* aChannel, bool aRedirected, nsIInputStream* aBody,
      nsIInterceptedBodyCallback* aBodyCallback);

 private:
  friend class nsHttpChannel;

  NavigationalPrefetchResponse();
  ~NavigationalPrefetchResponse();

  // Whether a navigation channel for aURI is the one to serve this response.
  // The channel a navigation starts with is, for a prefetch that was not
  // redirected. After a redirect the navigation replays the prefetch's
  // redirects, and the channel for the URL of the response is.
  bool IsFor(nsIURI* aURI) const;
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
