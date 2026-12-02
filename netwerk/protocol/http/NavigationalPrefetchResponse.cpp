/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NavigationalPrefetchResponse.h"

#include "mozilla/StaticPrefs_network.h"
#include "nsCRT.h"
#include "nsHttp.h"
#include "nsHttpChannel.h"
#include "nsHttpHandler.h"
#include "nsHttpResponseHead.h"
#include "nsIChannelEventSink.h"
#include "nsIInputStream.h"
#include "nsINetworkInterceptController.h"
#include "nsITransportSecurityInfo.h"
#include "nsIURI.h"
#include "nsMixedContentBlocker.h"
#include "nsQueryObject.h"

namespace mozilla::net {

enum class DecodedEncodings { None, All, Some };

// Which of the response's content encodings aChannel removed before its
// listener got the body. It only removes the ones it accepts; see
// HttpBaseChannel::DoApplyContentConversionsInternal.
static DecodedEncodings GetDecodedEncodings(nsHttpChannel* aChannel,
                                            nsIURI* aURI) {
  nsAutoCString encodings;
  if (!aChannel->HasAppliedConversion() ||
      NS_FAILED(aChannel->GetResponseHead()->GetHeader(nsHttp::Content_Encoding,
                                                       encodings))) {
    return DecodedEncodings::None;
  }
  bool secure =
      aURI->SchemeIs("https") ||
      (StaticPrefs::network_http_encoding_trustworthy_is_https() &&
       nsMixedContentBlocker::IsPotentiallyTrustworthyLoopbackURL(aURI));
  uint32_t total = 0;
  uint32_t decoded = 0;
  char* next = encodings.BeginWriting();
  while (char* encoding = nsCRT::strtok(next, HTTP_LWS ",", &next)) {
    if (++total <= 16 && gHttpHandler->IsAcceptableEncoding(encoding, secure)) {
      ++decoded;
    }
  }
  if (!decoded) {
    return DecodedEncodings::None;
  }
  return decoded == total ? DecodedEncodings::All : DecodedEncodings::Some;
}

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
  // These headers describe the body as it was on the wire. If the channel
  // decoded none of it, the navigation's channel is left to do the same.
  switch (GetDecodedEncodings(http, response->mURI)) {
    case DecodedEncodings::None:
      break;
    case DecodedEncodings::All:
      response->mHead->ClearHeader(nsHttp::Content_Encoding);
      response->mHead->SetContentLength(-1);
      break;
    case DecodedEncodings::Some:
      return nullptr;
  }
  (void)http->GetSecurityInfo(getter_AddRefs(response->mSecurityInfo));
  response->mSelfAddr = http->GetSelfAddr();
  response->mPeerAddr = http->GetPeerAddr();
  nsCOMPtr<nsILoadInfo> loadInfo = http->LoadInfo();
  response->mIPAddressSpace = loadInfo->GetIpAddressSpace();
  if (response->mIPAddressSpace == nsILoadInfo::IPAddressSpace::Unknown) {
    response->mIPAddressSpace = response->mPeerAddr.GetIpAddressSpace();
  }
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
