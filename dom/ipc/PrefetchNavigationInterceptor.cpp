/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "PrefetchNavigationInterceptor.h"

#include "mozilla/LoadInfo.h"
#include "mozilla/dom/ChannelInfo.h"
#include "mozilla/dom/PrefetchLog.h"
#include "mozilla/dom/PrefetchRecordParent.h"
#include "mozilla/dom/ServiceWorkerInterceptController.h"
#include "nsIAsyncInputStream.h"
#include "nsIChannel.h"
#include "nsIEncodedChannel.h"
#include "nsIHttpChannel.h"
#include "nsIHttpHeaderVisitor.h"
#include "nsNetUtil.h"

namespace mozilla::dom {

namespace {

// Copies the prefetch's response headers to the intercepted navigation.
class ResponseHeaderCopier final : public nsIHttpHeaderVisitor {
 public:
  NS_DECL_ISUPPORTS

  ResponseHeaderCopier(nsIInterceptedChannel* aTarget, bool aBodyIsDecoded)
      : mTarget(aTarget), mBodyIsDecoded(aBodyIsDecoded) {}

  NS_IMETHOD VisitHeader(const nsACString& aHeader,
                         const nsACString& aValue) override {
    // The prefetch has stored the cookies already.
    if (aHeader.LowerCaseEqualsLiteral("set-cookie")) {
      return NS_OK;
    }
    // These describe the body as it was on the wire.
    if (mBodyIsDecoded && (aHeader.LowerCaseEqualsLiteral("content-encoding") ||
                           aHeader.LowerCaseEqualsLiteral("content-length"))) {
      return NS_OK;
    }
    return mTarget->SynthesizeHeader(aHeader, aValue);
  }

 private:
  ~ResponseHeaderCopier() = default;

  nsCOMPtr<nsIInterceptedChannel> mTarget;
  bool mBodyIsDecoded;
};

NS_IMPL_ISUPPORTS(ResponseHeaderCopier, nsIHttpHeaderVisitor)

}  // namespace

NS_IMPL_ISUPPORTS(PrefetchNavigationInterceptor, nsINetworkInterceptController,
                  nsIInterceptedBodyCallback)

PrefetchNavigationInterceptor::PrefetchNavigationInterceptor(
    PrefetchRecordParent* aRecord, nsIChannel* aChannel,
    already_AddRefed<nsIAsyncInputStream> aBody)
    : mServiceWorkers(new ServiceWorkerInterceptController()),
      mRecord(aRecord),
      mPrefetchChannel(aChannel),
      mBody(aBody) {}

PrefetchNavigationInterceptor::~PrefetchNavigationInterceptor() { EndRead(); }

void PrefetchNavigationInterceptor::EndRead() {
  if (RefPtr<PrefetchRecordParent> record = mReadingRecord.forget()) {
    record->EndNavigationRead();
  }
}

NS_IMETHODIMP
PrefetchNavigationInterceptor::ShouldPrepareForIntercept(
    nsIURI* aURI, nsIChannel* aChannel, bool* aShouldIntercept) {
  nsresult rv = mServiceWorkers->ShouldPrepareForIntercept(aURI, aChannel,
                                                           aShouldIntercept);
  if (!mRecord) {
    return rv;
  }
  if (NS_FAILED(rv) || *aShouldIntercept) {
    LOG_SPECRULES(
        ("PrefetchNavigationInterceptor::ShouldPrepareForIntercept: this=%p "
         "left to the service worker",
         this));
    mRecord = nullptr;
    mPrefetchChannel = nullptr;
    mBody = nullptr;
    nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
    loadInfo->SetActivatedFromNavigationalPrefetch(false);
    return rv;
  }
  mIntercepting = true;
  *aShouldIntercept = true;
  return NS_OK;
}

NS_IMETHODIMP
PrefetchNavigationInterceptor::ChannelIntercepted(
    nsIInterceptedChannel* aChannel) {
  if (!mIntercepting) {
    return mServiceWorkers->ChannelIntercepted(aChannel);
  }
  mIntercepting = false;

  // On failure the caller resets the interception, and the navigation then
  // fetches from the network.
  nsresult rv = SynthesizeResponse(aChannel);
  if (NS_FAILED(rv)) {
    nsCOMPtr<nsIChannel> navigation;
    if (NS_SUCCEEDED(aChannel->GetChannel(getter_AddRefs(navigation))) &&
        navigation) {
      nsCOMPtr<nsILoadInfo> loadInfo = navigation->LoadInfo();
      loadInfo->SetActivatedFromNavigationalPrefetch(false);
    }
  }
  LOG_SPECRULES(
      ("PrefetchNavigationInterceptor::ChannelIntercepted: this=%p "
       "rv=0x%" PRIx32,
       this, static_cast<uint32_t>(rv)));
  return rv;
}

nsresult PrefetchNavigationInterceptor::SynthesizeResponse(
    nsIInterceptedChannel* aChannel) {
  RefPtr<PrefetchRecordParent> record = mRecord.forget();
  nsCOMPtr<nsIChannel> prefetchChannel = mPrefetchChannel.forget();
  nsCOMPtr<nsIAsyncInputStream> body = mBody.forget();

  nsCOMPtr<nsIHttpChannel> prefetchHttp = do_QueryInterface(prefetchChannel);
  nsCOMPtr<nsIChannel> navigation;
  if (!prefetchHttp ||
      NS_FAILED(aChannel->GetChannel(getter_AddRefs(navigation))) ||
      !navigation) {
    return NS_ERROR_UNEXPECTED;
  }

  uint32_t status = 0;
  nsAutoCString statusText;
  nsresult rv = prefetchHttp->GetResponseStatus(&status);
  NS_ENSURE_SUCCESS(rv, rv);
  (void)prefetchHttp->GetResponseStatusText(statusText);
  rv = aChannel->SynthesizeStatus(status, statusText);
  NS_ENSURE_SUCCESS(rv, rv);

  // The prefetch's listener gets the body decoded, unless the prefetch was
  // told not to.
  bool bodyIsDecoded = false;
  nsAutoCString encoding;
  if (nsCOMPtr<nsIEncodedChannel> encoded = do_QueryInterface(prefetchChannel);
      encoded && NS_SUCCEEDED(encoded->GetApplyConversion(&bodyIsDecoded)) &&
      bodyIsDecoded) {
    bodyIsDecoded = NS_SUCCEEDED(prefetchHttp->GetResponseHeader(
                        "Content-Encoding"_ns, encoding)) &&
                    !encoding.IsEmpty();
  }
  nsCOMPtr<nsIHttpHeaderVisitor> copier =
      new ResponseHeaderCopier(aChannel, bodyIsDecoded);
  rv = prefetchHttp->VisitResponseHeaders(copier);
  NS_ENSURE_SUCCESS(rv, rv);

  ChannelInfo channelInfo;
  channelInfo.InitFromChannel(prefetchChannel);
  rv = aChannel->SetChannelInfo(&channelInfo);
  NS_ENSURE_SUCCESS(rv, rv);

  // A prefetch that was redirected is replayed as one redirect, to the URL of
  // its final response. Like an HTTP redirect, it keeps the fragment.
  nsAutoCString finalURL;
  bool redirected = record->RedirectChain().Length() > 1;
  if (redirected) {
    nsCOMPtr<nsIURI> uri = record->RedirectChain().LastElement().mRequestURI;
    nsCOMPtr<nsIURI> navigationURI;
    nsAutoCString ref;
    bool hasRef = false;
    if (NS_SUCCEEDED(navigation->GetURI(getter_AddRefs(navigationURI))) &&
        navigationURI && NS_SUCCEEDED(uri->GetHasRef(&hasRef)) && !hasRef &&
        NS_SUCCEEDED(navigationURI->GetRef(ref)) && !ref.IsEmpty()) {
      nsCOMPtr<nsIURI> withRef;
      if (NS_SUCCEEDED(
              NS_GetURIWithNewRef(uri, ref, getter_AddRefs(withRef)))) {
        uri = withRef;
      }
    }
    rv = uri->GetSpec(finalURL);
    NS_ENSURE_SUCCESS(rv, rv);
  }

  if (!record->BeginNavigationRead()) {
    return NS_ERROR_NOT_AVAILABLE;
  }
  mReadingRecord = record;

  // An intercepted channel requires its response's tainting to be stated.
  nsCOMPtr<nsILoadInfo> loadInfo = navigation->LoadInfo();
  static_cast<net::LoadInfo*>(loadInfo.get())
      ->SynthesizeServiceWorkerTainting(LoadTainting::Basic);

  // The channel calls BodyComplete once it is done with the body, also if
  // this fails.
  return aChannel->StartSynthesizedResponse(body, this, nullptr, finalURL,
                                            redirected);
}

NS_IMETHODIMP
PrefetchNavigationInterceptor::BodyComplete(nsresult aRv) {
  LOG_SPECRULES(
      ("PrefetchNavigationInterceptor::BodyComplete: this=%p "
       "rv=0x%" PRIx32,
       this, static_cast<uint32_t>(aRv)));
  EndRead();
  return NS_OK;
}

}  // namespace mozilla::dom
