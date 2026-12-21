/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsChannelClassifier_h_
#define nsChannelClassifier_h_

#include "nsCOMPtr.h"
#include "nsIObserver.h"
#include "nsIURIClassifier.h"

class nsIChannel;

namespace mozilla {
namespace net {

class nsChannelClassifier final : public nsIURIClassifierCallback,
                                  public nsIObserver {
 public:
  explicit nsChannelClassifier(nsIChannel* aChannel);

  NS_DECL_ISUPPORTS
  NS_DECL_NSIURICLASSIFIERCALLBACK
  NS_DECL_NSIOBSERVER

  // Calls nsIURIClassifier.Classify and nsIURIClassifier.ClassifyRealTime with
  // the principal of the given channel, and cancels the channel on the first
  // bad verdict.
  void Start();

 private:
  class RealTimeCallback;

  // True if the channel is on the allow list.
  bool mIsAllowListed;
  // True if the channel has been suspended.
  bool mSuspendedChannel;
  // True while the suspended channel waits for the verdict of
  // nsIURIClassifier.Classify.
  bool mLocalPending = false;
  // True while the suspended channel waits for the verdict of
  // nsIURIClassifier.ClassifyRealTime.
  bool mRealTimePending = false;
  // Null once the channel has been blocked or resumed. Later verdicts are
  // ignored.
  nsCOMPtr<nsIChannel> mChannel;

  ~nsChannelClassifier();
  // Caches good classifications for the channel principal.
  void MarkEntryClassified(nsresult status);
  bool HasBeenClassified(nsIChannel* aChannel);
  // Helper function so that we ensure we call ContinueBeginConnect once
  // Start is called. Returns NS_OK if and only if we will get a callback
  // from the classifier service.
  nsresult StartInternal();
  // Helper function to check a URI against the hostname entitylist
  bool IsHostnameEntitylisted(nsIURI* aUri, const nsACString& aEntitylisted);

  void OnRealTimeClassifyComplete(nsresult aErrorCode, const nsACString& aList,
                                  const nsACString& aProvider,
                                  const nsACString& aFullHash);
  // Handles the verdict of either check, which aCheck names in the logs. The
  // first bad verdict cancels the channel. A good verdict resumes it once no
  // check is pending.
  void OnCheckComplete(const char* aCheck, nsresult aErrorCode,
                       const nsACString& aList, const nsACString& aProvider,
                       const nsACString& aFullHash);

  void AddShutdownObserver();
  void RemoveShutdownObserver();
  static nsresult SendThreatHitReport(nsIChannel* aChannel,
                                      const nsACString& aProvider,
                                      const nsACString& aList,
                                      const nsACString& aFullHash);
};

}  // namespace net
}  // namespace mozilla

#endif
