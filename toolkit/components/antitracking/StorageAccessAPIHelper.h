/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_antitrackingservice_h
#define mozilla_antitrackingservice_h

#include "nsString.h"
#include "mozilla/ContentBlockingNotifier.h"
#include "mozilla/MozPromise.h"
#include "mozilla/RefPtr.h"
#include "mozilla/StaticPrefs_privacy.h"
#include "nsIURIClassifier.h"
#include "nsIUrlClassifierFeature.h"

class nsIChannel;
class nsICookieJarSettings;
class nsIPermission;
class nsIPrincipal;
class nsIURI;
class nsPIDOMWindowInner;
class nsPIDOMWindowOuter;

namespace mozilla {

class OriginAttributes;

namespace dom {
class BrowsingContext;
class Document;
class WindowGlobalParent;
}  // namespace dom

class StorageAccessAPIHelper final {
 public:
  enum StorageAccessPromptChoices { eAllow, eAllowAutoGrant };

  // Outcome of a PWindowGlobal::RequestStorageAccess message.
  enum class StorageAccessRequestResult : uint8_t {
    eDenied,
    // Denied only because the request needed transient user activation and
    // had none; the content process reports that to the web console.
    eDeniedNoUserActivation,
    eAllowed,
    eAllowedAutoGrant,
  };
  typedef MozPromise<StorageAccessRequestResult, nsresult, true>
      StorageAccessRequestPromise;

  // Decides a storage access request sent by aRequester's window over
  // PWindowGlobal::RequestStorageAccess. Runs in the parent process only. For
  // eStorageAccessAPI the grantee is the window itself, for
  // ePrivilegeStorageAccessForOriginAPI it is aTrackingPrincipal, and for
  // eOpenerAfterUserInteraction the window is a popup and is granted access
  // under its opener's top-level document.
  [[nodiscard]] static RefPtr<StorageAccessRequestPromise>
  DecideStorageAccessRequestOnParentProcess(
      dom::WindowGlobalParent* aRequester,
      ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
      nsIPrincipal* aTrackingPrincipal, bool aHasUserActivation,
      bool aRequireUserActivation, bool aFrameOnly,
      const Maybe<bool>& aHadPriorUserInteraction);

  // This is a helper to send RequestStorageAccess on aInnerWindow.  The promise
  // always resolves; any failure to send the IPC is resolved as eDenied.
  [[nodiscard]] static RefPtr<StorageAccessRequestPromise>
  SendStorageAccessRequest(
      nsPIDOMWindowInner* aInnerWindow, nsIPrincipal* aTrackingPrincipal,
      ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
      bool aHasUserActivation, bool aRequireUserActivation, bool aFrameOnly,
      bool aQueryOnly = false,
      const Maybe<bool>& aHadPriorUserInteraction = Nothing());

  typedef MozPromise<nsresult, bool, true> ParentAccessGrantPromise;
  static RefPtr<ParentAccessGrantPromise> SaveAccessForOriginOnParentProcess(
      nsIPrincipal* aParentPrincipal, nsIPrincipal* aTrackingPrincipal,
      StorageAccessPromptChoices aAllowMode, bool aFrameOnly,
      uint64_t aExpirationTime =
          StaticPrefs::privacy_restrict3rdpartystorage_expiration());

  // This function checks if the document has explicit permission either to
  // allow or deny access to cookies. This may be because of the "cookie"
  // permission or because the domain is on the ContentBlockingAllowList
  // e.g. because the user flipped the sheild.
  // This returns:
  //   Some(true) if unpartitioned cookies will be permitted
  //   Some(false) if unpartitioned cookies will be blocked
  //   None if it is not clear from permission alone what to do
  static Maybe<bool> CheckCookiesPermittedDecidesStorageAccessAPI(
      nsICookieJarSettings* aCookieJarSettings,
      nsIPrincipal* aRequestingPrincipal);

  // This function checks if the browser settings give explicit permission
  // either to allow or deny access to cookies. This only checks the
  // cookieBehavior setting. This requires an additional bool to indicate
  // whether or not the context considered is third-party. This returns:
  //   Some(true) if unpartitioned cookies will be permitted
  //   Some(false) if unpartitioned cookies will be blocked
  //   None if it is not clear from settings alone what to do
  static Maybe<bool> CheckBrowserSettingsDecidesStorageAccessAPI(
      nsICookieJarSettings* aCookieJarSettings, bool aThirdParty,
      bool aIsOnThirdPartySkipList, bool aIsThirdPartyTracker);

  // This function checks if the document's context (like if it is third-party
  // or an iframe) gives an answer of how a the StorageAccessAPI call, that is
  // meant to be called by an embedded third party, should return.
  // This requires an argument that allows some checks to be run only if the
  // caller of this function is performing a request for storage access.
  // This returns:
  //   Some(true) if the calling context has access to cookies if it is not
  //              disallowed by the browser settings and cookie permissions
  //   Some(false) if the calling context should not have access to cookies if
  //               it is not expressly allowed by the browser settings and
  //               cookie permissions
  //   None if the calling context does not determine the document's access to
  //        unpartitioned cookies
  static Maybe<bool> CheckCallingContextDecidesStorageAccessAPI(
      dom::Document* aDocument, bool aRequestingStorageAccess);

  // This function checks if the document's context (like if it is third-party
  // or an iframe) gives an answer of how a the StorageAccessAPI call that is
  // meant to be called in a top-level context, should return.
  // This returns:
  //   Some(true) if the calling context indicates calls to the top-level
  //              API must resolve if it is not
  //              disallowed by the browser settings and cookie permissions
  //   Some(false) if the calling context must reject when calling top level
  //               portions of the API if it is not expressly allowed by the
  //               browser settings and cookie permissions
  //   None if the calling context does not determine the outcome of the
  //        document's use of the top-level portions of the Storage Access API.
  static Maybe<bool> CheckSameSiteCallingContextDecidesStorageAccessAPI(
      dom::Document* aDocument, bool aRequireUserActivation);

  // This function checks if the document has already been granted or denied
  // access to its unpartitioned cookies by the StorageAccessAPI
  // This returns:
  //   Some(true) if the document has been granted access by the Storage Access
  //              API before
  //   Some(false) if the document has been denied access by the Storage Access
  //               API before
  //   None if the document has not been granted or denied access by the Storage
  //        Access API before
  static Maybe<bool> CheckExistingPermissionDecidesStorageAccessAPI(
      dom::Document* aDocument, bool aRequestingStorageAccess);

 private:
  // Records a grant of aGrant (eAllowed or eAllowedAutoGrant) decided for
  // aTrackingPrincipal under the window aTopLevelWindowId: telemetry, the
  // console report and the permission itself. Resolves with aGrant, or eDenied
  // if the permission could not be stored.
  [[nodiscard]] static RefPtr<StorageAccessRequestPromise>
  StoreStorageAccessGrantOnParentProcess(
      dom::BrowsingContext* aParentContext, uint64_t aTopLevelWindowId,
      nsIPrincipal* aTrackingPrincipal,
      ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
      StorageAccessRequestResult aGrant);

  // Flips the storage access flag of every window in aParentContext's
  // browsing context group that shares its top-level site and is same-origin
  // with aTrackingOrigin, including aParentContext's own window.
  static void UpdateAllowAccessOnParentProcess(
      dom::BrowsingContext* aParentContext, const nsACString& aTrackingOrigin);
};

class StorageAccessGrantTelemetryClassification
    : public nsIUrlClassifierFeatureCallback {
 private:
  uint16_t mType;
  explicit StorageAccessGrantTelemetryClassification(uint16_t aType);
  virtual ~StorageAccessGrantTelemetryClassification() = default;

 public:
  NS_DECL_ISUPPORTS
  NS_DECL_NSIURLCLASSIFIERFEATURECALLBACK
  static void MaybeReportTracker(uint16_t aType, nsIURI* aURI);
};

}  // namespace mozilla

#endif  // mozilla_antitrackingservice_h
