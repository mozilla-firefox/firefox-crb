/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NavigationalPrefetchResponse.h"

#include "nsHttpChannel.h"
#include "nsHttpResponseHead.h"
#include "nsIChannelEventSink.h"
#include "nsIInputStream.h"
#include "nsINetworkInterceptController.h"
#include "nsITransportSecurityInfo.h"
#include "nsIURI.h"
#include "nsQueryObject.h"

namespace mozilla::net {

NavigationalPrefetchResponse::NavigationalPrefetchResponse() = default;
NavigationalPrefetchResponse::~NavigationalPrefetchResponse() = default;

// static
already_AddRefed<NavigationalPrefetchResponse>
NavigationalPrefetchResponse::Create(
    nsIChannel* aChannel, bool aRedirected, nsIInputStream* aBody,
    nsIInterceptedBodyCallback* aBodyCallback) {
  MOZ_ASSERT(aBody);
  RefPtr<nsHttpChannel> http = do_QueryObject(aChannel);
  if (!http || !http->GetResponseHead()) {
    return nullptr;
  }

  RefPtr<NavigationalPrefetchResponse> response =
      new NavigationalPrefetchResponse();
  if (NS_FAILED(http->GetURI(getter_AddRefs(response->mURI))) ||
      !response->mURI) {
    return nullptr;
  }
  response->mRedirected = aRedirected;
  response->mHead =
      std::make_unique<nsHttpResponseHead>(*http->GetResponseHead());
  // The prefetch has stored the cookies already.
  response->mHead->ClearHeader(nsHttp::Set_Cookie);
  // A listener gets the body decoded, unless the channel was told not to.
  // These headers describe the body as it was on the wire.
  bool decoded = false;
  if (NS_SUCCEEDED(http->GetApplyConversion(&decoded)) && decoded &&
      response->mHead->HasHeader(nsHttp::Content_Encoding)) {
    response->mHead->ClearHeader(nsHttp::Content_Encoding);
    response->mHead->SetContentLength(-1);
  }
  (void)http->GetSecurityInfo(getter_AddRefs(response->mSecurityInfo));
  response->mBody = aBody;
  response->mBodyCallback = aBodyCallback;
  return response.forget();
}

bool NavigationalPrefetchResponse::IsFor(nsIURI* aURI) const {
  if (!mRedirected) {
    return true;
  }
  bool equal = false;
  return NS_SUCCEEDED(mURI->EqualsExceptRef(aURI, &equal)) && equal;
}

bool NavigationalPrefetchResponse::FollowsRedirect(
    uint32_t aRedirectFlags) const {
  return mRedirected ||
         (aRedirectFlags & nsIChannelEventSink::REDIRECT_INTERNAL);
}

}  // namespace mozilla::net
