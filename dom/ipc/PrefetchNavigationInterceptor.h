/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_PrefetchNavigationInterceptor_h
#define mozilla_dom_PrefetchNavigationInterceptor_h

#include "mozilla/RefPtr.h"
#include "nsCOMPtr.h"
#include "nsINetworkInterceptController.h"

class nsIAsyncInputStream;
class nsIChannel;

namespace mozilla::dom {

class PrefetchRecordParent;

// Serves a navigation from a speculation rules prefetch whose body is still
// arriving. The navigation channel is intercepted, as it is for a service
// worker, and given the prefetch's response head and a stream of its body.
// A service worker that wants the navigation takes precedence; the prefetch
// is then not used.
class PrefetchNavigationInterceptor final
    : public nsINetworkInterceptController,
      public nsIInterceptedBodyCallback {
 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSINETWORKINTERCEPTCONTROLLER
  NS_DECL_NSIINTERCEPTEDBODYCALLBACK

  // aChannel is the prefetch's channel and aBody the stream of its body.
  PrefetchNavigationInterceptor(PrefetchRecordParent* aRecord,
                                nsIChannel* aChannel,
                                already_AddRefed<nsIAsyncInputStream> aBody);

 private:
  ~PrefetchNavigationInterceptor();

  nsresult SynthesizeResponse(nsIInterceptedChannel* aChannel);
  void EndRead();

  nsCOMPtr<nsINetworkInterceptController> mServiceWorkers;
  // These are null once the navigation was intercepted, or given up on.
  RefPtr<PrefetchRecordParent> mRecord;
  nsCOMPtr<nsIChannel> mPrefetchChannel;
  nsCOMPtr<nsIAsyncInputStream> mBody;
  // The record a navigation is currently reading the body of.
  RefPtr<PrefetchRecordParent> mReadingRecord;
  // Whether ShouldPrepareForIntercept asked to intercept for the prefetch.
  bool mIntercepting = false;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_PrefetchNavigationInterceptor_h
