/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_EarlyHintRegistrar_h_
#define mozilla_net_EarlyHintRegistrar_h_

#include "mozilla/AlreadyAddRefed.h"
#include "mozilla/RefCounted.h"
#include "mozilla/dom/ipc/IdType.h"
#include "nsRefPtrHashtable.h"
#include "nsTHashMap.h"

class nsILoadInfo;
class nsIParentChannel;
class nsIURI;

namespace mozilla::net {

class EarlyHintPreloader;

/*
 * Registrar for pairing EarlyHintPreloader and HttpChannelParent via
 * earlyHintPreloaderId. EarlyHintPreloader has to be registered first.
 * EarlyHintPreloader::OnParentReady will be invoked to notify the
 * EarlyHintpreloader about the existence of the associated HttpChannelParent.
 */
class EarlyHintRegistrar final : public RefCounted<EarlyHintRegistrar> {
  using EarlyHintHashtable =
      nsRefPtrHashtable<nsUint64HashKey, EarlyHintPreloader>;

 public:
  MOZ_DECLARE_REFCOUNTED_TYPENAME(EarlyHintRegistrar)

  EarlyHintRegistrar();
  ~EarlyHintRegistrar();

  /*
   * Store EarlyHintPreloader for the HttpChannelParent to connect back to.
   *
   * @param aEarlyHintPreloaderId identifying the EarlyHintPreloader
   * @param aEhp the EarlyHintPreloader to store
   */
  void RegisterEarlyHint(uint64_t aEarlyHintPreloaderId,
                         EarlyHintPreloader* aEhp);

  /*
   * Link the provided nsIParentChannel with the associated EarlyHintPreloader.
   *
   * @param aEarlyHintPreloaderId identifying the EarlyHintPreloader
   * @param aParent the nsIParentChannel to be paired
   * @param aChannelId the id of the nsIChannel connecting to the
   *        EarlyHintPreloader.
   */
  bool LinkParentChannel(dom::ContentParentId aCpId,
                         uint64_t aEarlyHintPreloaderId,
                         nsIParentChannel* aParent);

  /*
   * Returns true if an EarlyHintPreloader is registered for
   * aEarlyHintPreloaderId and was started for the request described by aURI
   * and aLoadInfo.
   */
  bool MatchesRequest(uint64_t aEarlyHintPreloaderId, nsIURI* aURI,
                      nsILoadInfo* aLoadInfo);

  /*
   * Delete previous stored EarlyHintPreloader
   *
   * @param aEarlyHintPreloaderId identifying the EarlyHintPreloader
   */
  void DeleteEntry(dom::ContentParentId aCpId, uint64_t aEarlyHintPreloaderId);

  /*
   * This is called when "profile-change-net-teardown" is observed. We use this
   * to cancel the ongoing preload and clear the linked EarlyHintPreloader
   * objects.
   */
  static void CleanUp();

  // Lets a request from the tab aBrowserId that matches the preload use it
  // without its id: for preloads the parent found in a document, which
  // content isn't told about.  Tabs are identified by their browser id, since
  // a navigation can replace the browsing context.
  void AllowMatchByURL(uint64_t aEarlyHintPreloaderId, uint64_t aBrowserId);

  // Returns the id of a preload allowed by AllowMatchByURL that aURI and
  // aLoadInfo's request from aCpId in the tab aBrowserId can use, or 0.  A
  // deferred preload for aURI that hasn't been opened yet is marked as
  // requested by content instead.
  uint64_t FindByURL(dom::ContentParentId aCpId, uint64_t aBrowserId,
                     nsIURI* aURI, nsILoadInfo* aLoadInfo);

  // Singleton accessor
  static already_AddRefed<EarlyHintRegistrar> GetOrCreate();

 private:
  // Store unlinked EarlyHintPreloader objects.
  EarlyHintHashtable mEarlyHint;
  // Preload id to the browser id of its document.
  nsTHashMap<uint64_t, uint64_t> mMatchByURL;
};

}  // namespace mozilla::net

#endif  // mozilla_net_EarlyHintRegistrar_h_
