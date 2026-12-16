/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AntiTrackingLog.h"
#include "StorageAccessAPIHelper.h"
#include "AntiTrackingUtils.h"
#include "TemporaryAccessGrantObserver.h"

#include "mozilla/BounceTrackingProtection.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/Components.h"
#include "mozilla/ContentBlockingAllowList.h"
#include "mozilla/ContentBlockingUserInteraction.h"
#include "mozilla/dom/BindingDeclarations.h"
#include "mozilla/dom/BrowsingContext.h"
#include "mozilla/dom/BrowsingContextGroup.h"
#include "mozilla/dom/CanonicalBrowsingContext.h"
#include "mozilla/dom/ContentChild.h"
#include "mozilla/dom/ContentParent.h"
#include "mozilla/dom/Document.h"
#include "mozilla/dom/PermissionsPolicy.h"
#include "mozilla/dom/RemoteWebProgressRequest.h"
#include "mozilla/dom/SessionHistoryEntry.h"
#include "mozilla/dom/WindowContext.h"
#include "mozilla/dom/WindowGlobalChild.h"
#include "mozilla/dom/WindowGlobalParent.h"
#include "mozilla/dom/Element.h"
#include "mozilla/net/CookieJarSettings.h"
#include "mozilla/PermissionManager.h"
#include "mozilla/StaticPrefs_network.h"
#include "mozilla/StaticPrefs_privacy.h"
#include "mozilla/glean/AntitrackingMetrics.h"
#include "mozilla/glean/DomMetrics.h"
#include "mozilla/Preferences.h"
#include "mozilla/ResultVariant.h"
#include "mozilla/StaticPrefs_dom.h"
#include "mozIThirdPartyUtil.h"
#include "nsContentPermissionHelper.h"
#include "nsContentUtils.h"
#include "nsIBrowserUsage.h"
#include "nsIClassifiedChannel.h"
#include "nsICookiePermission.h"
#include "nsICookieService.h"
#include "nsIPermission.h"
#include "nsIPrincipal.h"
#include "nsIURI.h"
#include "nsIURIClassifier.h"
#include "nsIUrlClassifierFeature.h"
#include "nsIOService.h"
#include "nsIWebProgressListener.h"
#include "nsImportModule.h"
#include "nsScriptSecurityManager.h"
#include "StorageAccess.h"
#include "nsStringFwd.h"
#include "nsThreadUtils.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

namespace mozilla {

LazyLogModule gAntiTrackingLog("AntiTracking");

}

using namespace mozilla;
using mozilla::dom::BrowsingContext;
using mozilla::dom::ContentChild;
using mozilla::dom::Document;
using mozilla::dom::WindowGlobalParent;
using mozilla::net::CookieJarSettings;

namespace {

bool GetTopLevelWindowId(BrowsingContext* aParentContext, uint32_t aBehavior,
                         uint64_t& aTopLevelInnerWindowId) {
  MOZ_ASSERT(aParentContext);

  aTopLevelInnerWindowId =
      (aBehavior == nsICookieService::BEHAVIOR_REJECT_TRACKER)
          ? AntiTrackingUtils::GetTopLevelStorageAreaWindowId(aParentContext)
          : AntiTrackingUtils::GetTopLevelAntiTrackingWindowId(aParentContext);
  return aTopLevelInnerWindowId != 0;
}

// The list of feature names for trackers that have been annotated.
static StaticAutoPtr<nsTArray<nsCString>> sUrlClassifierFeatureNamesForTrackers;

const nsTArray<nsCString>& GetClassifierFeatureNamesForTrackers() {
  if (!sUrlClassifierFeatureNamesForTrackers) {
    sUrlClassifierFeatureNamesForTrackers = new nsTArray<nsCString>({
        "emailtracking-protection"_ns,
        "fingerprinting-annotation"_ns,
        "socialtracking-annotation"_ns,
        "tracking-annotation"_ns,
    });

    RunOnShutdown([] {
      sUrlClassifierFeatureNamesForTrackers->Clear();
      sUrlClassifierFeatureNamesForTrackers = nullptr;
    });
  }
  return *sUrlClassifierFeatureNamesForTrackers;
}

// We hardcode this block reason since the first-party storage access
// permission is granted for the purpose of blocking trackers.
// Note that if aReason is eOpenerAfterUserInteraction and the
// trackingPrincipal is not in a blocklist, we don't check the
// user-interaction state, because it could be that the current process has
// just sent the request to store the user-interaction permission into the
// parent, without having received the permission itself yet.
//
// For ePrivilegeStorageAccessForOriginAPI, we explicitly don't check the user
// interaction for the tracking origin.
//
// If the user-interaction state is available via aHadPriorUserInteraction,
// we use that value with a fallback to getting the current interaction state
bool IsMissingRequiredUserInteraction(
    dom::BrowsingContext* aParentContext, nsIPrincipal* aTrackingPrincipal,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(aTrackingPrincipal);

  if (aReason == ContentBlockingNotifier::ePrivilegeStorageAccessForOriginAPI) {
    return false;
  }

  bool isInPrefList = false;
  aTrackingPrincipal->IsURIInPrefList(
      "privacy.restrict3rdpartystorage."
      "userInteractionRequiredForHosts",
      &isInPrefList);
  if (!isInPrefList || aHadPriorUserInteraction.valueOrFrom([&] {
        return ContentBlockingUserInteraction::Exists(aTrackingPrincipal);
      })) {
    return false;
  }

  LOG_PRIN(("Tracking principal (%s) hasn't been interacted with before, "
            "refusing to add a first-party storage permission to access it",
            _spec),
           aTrackingPrincipal);
  ContentBlockingNotifier::OnDecision(
      aParentContext, ContentBlockingNotifier::BlockingDecision::eBlock,
      nsIWebProgressListener::STATE_COOKIES_BLOCKED_TRACKER);
  return true;
}

}  // namespace

namespace {

using dom::ContentPermissionRequestBaseNoWindow;
using dom::Element;
using dom::PermissionChoice;
using dom::PermissionRequest;

// The parent-process doorhanger request for a storage access grant.
// It drives the "storage-access" prompt.
class StorageAccessPermissionRequestParent final
    : public ContentPermissionRequestBaseNoWindow {
 public:
  NS_DECL_ISUPPORTS

  StorageAccessPermissionRequestParent(WindowGlobalParent* aRequester,
                                       nsIPrincipal* aPrincipal,
                                       nsIPrincipal* aTopLevelPrincipal,
                                       bool aHasUserActivation, bool aFrameOnly,
                                       std::function<void(bool)>&& aResolver)
      : ContentPermissionRequestBaseNoWindow(aPrincipal, aTopLevelPrincipal,
                                             "storage-access"_ns,
                                             aHasUserActivation, false),
        mRequester(aRequester),
        mResolver(std::move(aResolver)) {
    mOptions.SetLength(2);
    // Location 0 is no longer sent.
    if (aFrameOnly) {
      mOptions.ElementAt(1) = u"1"_ns;
    }
    mPermissionRequests.AppendElement(PermissionRequest(mType, mOptions));
  }

  NS_IMETHOD GetElement(Element** aElement) override {
    RefPtr<Element> element = mRequester->GetRootOwnerElement();
    element.forget(aElement);
    return NS_OK;
  }

  void GetPermissionOptions(nsTArray<nsString>& aOptions) const override {
    aOptions.AppendElements(mOptions);
  }

  NS_IMETHOD Cancel() override {
    Resolve(false);
    return NS_OK;
  }

  NS_IMETHOD Allow(JS::Handle<JS::Value> aChoices) override {
    nsTArray<PermissionChoice> choices;
    nsresult rv = dom::TranslateChoices(aChoices, mPermissionRequests, choices);
    if (NS_FAILED(rv)) {
      return rv;
    }
    Resolve(choices.Length() == 1 &&
            choices[0].choice().EqualsLiteral("allow"));
    return NS_OK;
  }

  // Settles the request once; later calls are ignored.
  void Resolve(bool aAllowed) {
    if (mResolver) {
      auto resolver = std::move(mResolver);
      mResolver = nullptr;
      resolver(aAllowed);
    }
  }

 private:
  ~StorageAccessPermissionRequestParent() { Resolve(false); }

  RefPtr<WindowGlobalParent> mRequester;
  nsTArray<nsString> mOptions;
  nsTArray<PermissionRequest> mPermissionRequests;
  std::function<void(bool)> mResolver;
};

NS_IMPL_ISUPPORTS(StorageAccessPermissionRequestParent,
                  nsIContentPermissionRequest)

// Resolves after the random 0..3 s delay that
// dom.storage_access.auto_grants.delayed asks for, or immediately.
RefPtr<GenericPromise> MaybeDelayAutomaticGrant() {
  if (!StaticPrefs::dom_storage_access_auto_grants_delayed()) {
    return GenericPromise::CreateAndResolve(true, __func__);
  }
  std::srand(static_cast<unsigned>(PR_Now()));
  uint32_t delay = static_cast<uint32_t>(std::abs(std::rand())) % 3000;
  if (!delay) {
    return GenericPromise::CreateAndResolve(true, __func__);
  }
  RefPtr<GenericPromise::Private> promise =
      new GenericPromise::Private(__func__);
  nsresult rv = NS_DelayedDispatchToCurrentThread(
      NS_NewRunnableFunction("DelayedAllowAutoGrantCallback",
                             [promise] { promise->Resolve(true, __func__); }),
      delay);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    promise->Resolve(true, __func__);
  }
  return promise;
}

// Whether aPrincipal may be granted storage access without a prompt: it has
// been interacted with, and it holds grants under fewer sites than the
// concurrent auto-grant budget allows.
bool AutomaticStorageAccessPermissionCanBeGranted(nsIPrincipal* aPrincipal) {
  if (!StaticPrefs::dom_storage_access_auto_grants()) {
    return false;
  }

  if (!ContentBlockingUserInteraction::Exists(aPrincipal)) {
    return false;
  }

  nsCOMPtr<nsIBrowserUsage> bu = do_ImportESModule(
      "resource:///modules/BrowserUsageTelemetry.sys.mjs", fallible);
  if (NS_WARN_IF(!bu)) {
    return false;
  }

  uint32_t uniqueDomainsVisitedInPast24Hours = 0;
  nsresult rv = bu->GetUniqueDomainsVisitedInPast24Hours(
      &uniqueDomainsVisitedInPast24Hours);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return false;
  }

  Maybe<size_t> maybeOriginsThirdPartyHasAccessTo =
      AntiTrackingUtils::CountSitesAllowStorageAccess(aPrincipal);
  if (maybeOriginsThirdPartyHasAccessTo.isNothing()) {
    return false;
  }
  size_t originsThirdPartyHasAccessTo =
      maybeOriginsThirdPartyHasAccessTo.value();

  // one percent of the number of top-levels origins visited in the current
  // session (but not to exceed 24 hours), or the value of the
  // dom.storage_access.max_concurrent_auto_grants preference, whichever is
  // higher.
  size_t maxConcurrentAutomaticGrants = std::max(
      std::max(int(std::floor(uniqueDomainsVisitedInPast24Hours / 100)),
               StaticPrefs::dom_storage_access_max_concurrent_auto_grants()),
      0);

  return originsThirdPartyHasAccessTo < maxConcurrentAutomaticGrants;
}

// From the parent process we can show a doorhanger for the "storage-access"
// permission. First, check if we are bypassing it with the testing pref,
// or if we are able to auto-grant the permission.
RefPtr<StorageAccessAPIHelper::StorageAccessRequestPromise>
PromptForStorageAccessInParent(WindowGlobalParent* aRequester,
                               nsIPrincipal* aTrackingPrincipal,
                               nsIPrincipal* aTopLevelPrincipal,
                               bool aHasUserActivation, bool aFrameOnly) {
  using Result = StorageAccessAPIHelper::StorageAccessRequestResult;
  using GrantPromise = StorageAccessAPIHelper::StorageAccessRequestPromise;
  using PromptResult = dom::ContentPermissionRequestBase::PromptResult;

  PromptResult prompt = PromptResult::Pending;
  if (Preferences::GetBool("dom.storage_access.prompt.testing", false)) {
    prompt =
        Preferences::GetBool("dom.storage_access.prompt.testing.allow", true)
            ? PromptResult::Granted
            : PromptResult::Denied;
  }
  if (prompt == PromptResult::Pending) {
    glean::dom::storage_access_api_ui
        .EnumGet(glean::dom::StorageAccessApiUiLabel::eRequest)
        .Add();
  }

  bool excludedTracker =
      aRequester->GetIsThirdPartyTrackingResourceWindow() &&
      StaticPrefs::
          dom_storage_access_auto_grants_exclude_third_party_trackers();
  if (prompt == PromptResult::Pending && aHasUserActivation &&
      StaticPrefs::privacy_antitracking_enableWebcompat() && !excludedTracker &&
      AutomaticStorageAccessPermissionCanBeGranted(aTrackingPrincipal)) {
    glean::dom::storage_access_api_ui
        .EnumGet(glean::dom::StorageAccessApiUiLabel::eAllowautomatically)
        .Add();
    return MaybeDelayAutomaticGrant()->Then(
        GetCurrentSerialEventTarget(), __func__,
        [](const GenericPromise::ResolveOrRejectValue&) {
          return GrantPromise::CreateAndResolve(Result::eAllowedAutoGrant,
                                                __func__);
        });
  }
  if (prompt == PromptResult::Granted) {
    return GrantPromise::CreateAndResolve(Result::eAllowed, __func__);
  }
  if (prompt == PromptResult::Denied) {
    return GrantPromise::CreateAndResolve(Result::eDenied, __func__);
  }

  RefPtr<GrantPromise::Private> promise = new GrantPromise::Private(__func__);
  RefPtr<StorageAccessPermissionRequestParent> request =
      new StorageAccessPermissionRequestParent(
          aRequester, aTrackingPrincipal, aTopLevelPrincipal,
          aHasUserActivation, aFrameOnly, [promise](bool aAllowed) {
            glean::dom::storage_access_api_ui
                .EnumGet(aAllowed ? glean::dom::StorageAccessApiUiLabel::eAllow
                                  : glean::dom::StorageAccessApiUiLabel::eDeny)
                .Add();
            promise->Resolve(aAllowed ? Result::eAllowed : Result::eDenied,
                             __func__);
          });
  NS_DispatchToMainThread(NS_NewRunnableFunction(
      "StorageAccessPermissionRequestParent::Prompt", [request] {
        if (NS_FAILED(dom::nsContentPermissionUtils::AskPermission(request,
                                                                   nullptr))) {
          request->Resolve(false);
        }
      }));
  return promise;
}

// Tests the plain 3rdPartyStorage permission for aTrackingPrincipal under
// aTopPrincipal, ignoring frame-only grants.
bool HasStoragePermissionInParent(nsIPrincipal* aTopPrincipal,
                                  nsIPrincipal* aTrackingPrincipal) {
  nsAutoCString type;
  if (!AntiTrackingUtils::CreateStoragePermissionKey(aTrackingPrincipal,
                                                     type)) {
    return false;
  }
  RefPtr<PermissionManager> permManager = PermissionManager::GetInstance();
  if (!permManager) {
    return false;
  }
  uint32_t action = nsIPermissionManager::UNKNOWN_ACTION;
  nsresult rv =
      permManager->TestPermissionFromPrincipal(aTopPrincipal, type, &action);
  return NS_SUCCEEDED(rv) && action == nsIPermissionManager::ALLOW_ACTION;
}

// Records a grant in the parent: the telemetry that the window's process used
// to record, and the "unblocked" content blocking event of the tab.
void RecordGrantInParent(
    BrowsingContext* aParentContext, const nsACString& aTrackingOrigin,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason) {
  glean::contentblocking::storage_access_granted_count
      .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                   eStoragegranted)
      .Add();

  nsCOMPtr<nsIURI> trackingURI;
  if (NS_FAILED(NS_NewURI(getter_AddRefs(trackingURI), aTrackingOrigin))) {
    trackingURI = nullptr;
  }

  switch (aReason) {
    case ContentBlockingNotifier::eStorageAccessAPI:
      glean::contentblocking::storage_access_granted_count
          .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                       eStorageaccessapi)
          .Add();
      if (trackingURI) {
        StorageAccessGrantTelemetryClassification::MaybeReportTracker(
            static_cast<uint16_t>(
                glean::contentblocking::StorageAccessGrantedCountLabel::
                    eStorageaccessapiCt),
            trackingURI);
      }
      break;
    case ContentBlockingNotifier::eOpenerAfterUserInteraction:
      glean::contentblocking::storage_access_granted_count
          .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                       eOpenerafterui)
          .Add();
      if (trackingURI) {
        StorageAccessGrantTelemetryClassification::MaybeReportTracker(
            static_cast<uint16_t>(
                glean::contentblocking::StorageAccessGrantedCountLabel::
                    eOpenerafteruiCt),
            trackingURI);
      }
      break;
    default:
      break;
  }

  RefPtr<WindowGlobalParent> parentWindow =
      aParentContext->Canonical()->GetCurrentWindowGlobal();
  RefPtr<WindowGlobalParent> topWindow =
      aParentContext->Top()->Canonical()->GetCurrentWindowGlobal();
  if (!parentWindow || !topWindow) {
    return;
  }
  // Describe the request the way the document's load did: the entry records
  // the channel's final URI and its original URI. A pushState entry has no
  // original URI, and a window may have no entry at all.
  nsCOMPtr<nsIURI> requestURI = parentWindow->GetDocumentURI();
  nsCOMPtr<nsIURI> originalURI;
  if (dom::SessionHistoryEntry* entry =
          aParentContext->Canonical()->GetActiveSessionHistoryEntry()) {
    if (entry->Info().GetURI()) {
      requestURI = entry->Info().GetURI();
    }
    originalURI = entry->Info().GetOriginalURI();
  }
  if (!requestURI) {
    return;
  }
  nsCOMPtr<nsIRequest> request = MakeAndAddRef<dom::RemoteWebProgressRequest>(
      requestURI, originalURI ? originalURI : requestURI, ""_ns);
  topWindow->NotifyContentBlockingEvent(
      nsIWebProgressListener::STATE_COOKIES_BLOCKED_TRACKER, request, false,
      aTrackingOrigin, Some(aReason), Nothing());
}

// The principal a grant goes to and the top-level window it is keyed under.
struct StorageAccessGrantTarget {
  nsCOMPtr<nsIPrincipal> mTrackingPrincipal;
  uint64_t mTopLevelWindowId = 0;
};

// Applies the settings of aParentContext's window that decide a request on
// their own. Otherwise names the target of the grant: aPrincipal under
// aParentContext's own window when that window is first-party, and the
// principal of aParentContext itself under its anti-tracking top-level window
// when it is third-party.
Result<StorageAccessGrantTarget,
       StorageAccessAPIHelper::StorageAccessRequestResult>
ResolveStorageAccessGrantTarget(
    nsIPrincipal* aPrincipal, BrowsingContext* aParentContext,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason) {
  using Decision = StorageAccessAPIHelper::StorageAccessRequestResult;
  MOZ_ASSERT(aPrincipal);
  MOZ_ASSERT(aParentContext);

  if (aReason == ContentBlockingNotifier::eOpenerAfterUserInteraction &&
      (!StaticPrefs::privacy_antitracking_enableWebcompat() ||
       !StaticPrefs::
           privacy_restrict3rdpartystorage_heuristic_opened_window_after_interaction())) {
    LOG(
        ("Bailing out early because the window open after interaction "
         "heuristic is disabled by pref"));
    return Err(Decision::eDenied);
  }

  if (MOZ_LOG_TEST(gAntiTrackingLog, mozilla::LogLevel::Debug)) {
    nsAutoCString origin;
    aPrincipal->GetOriginNoSuffix(origin);
    LOG(("Adding a first-party storage exception for %s, triggered by %s",
         PromiseFlatCString(origin).get(),
         AntiTrackingUtils::GrantedReasonToString(aReason).get()));
  }

  RefPtr<dom::WindowContext> parentWindowContext =
      aParentContext->GetCurrentWindowContext();
  if (!parentWindowContext) {
    LOG(
        ("No window context found for our parent browsing context, bailing out "
         "early"));
    return Err(Decision::eDenied);
  }

  if (parentWindowContext->GetCookieBehavior().isNothing()) {
    LOG(
        ("No cookie behaviour found for our parent window context, bailing "
         "out early"));
    return Err(Decision::eDenied);
  }

  // Only add storage permission when there is a reason to do so.
  uint32_t behavior = *parentWindowContext->GetCookieBehavior();
  if (!CookieJarSettings::IsRejectThirdPartyContexts(behavior)) {
    LOG(
        ("Disabled by network.cookie.cookieBehavior pref (%d), bailing out "
         "early",
         behavior));
    return Err(Decision::eAllowedAutoGrant);
  }

  MOZ_ASSERT(behavior == nsICookieService::BEHAVIOR_REJECT_TRACKER ||
             behavior == nsICookieService::BEHAVIOR_PARTITION_FOREIGN);

  // No need to continue when we are already in the allow list.
  if (parentWindowContext->GetIsOnContentBlockingAllowList()) {
    return Err(Decision::eAllowedAutoGrant);
  }

  // Make sure storage access isn't disabled
  if (!aParentContext->IsTopContent() &&
      AntiTrackingUtils::StorageAccessSandboxed(
          aParentContext->GetSandboxFlags())) {
    LOG(("Our document is sandboxed"));
    return Err(Decision::eDenied);
  }

  bool isParentThirdParty = parentWindowContext->GetIsThirdPartyWindow();

  LOG(("The current resource is %s-party",
       isParentThirdParty ? "third" : "first"));

  StorageAccessGrantTarget target;
  if (!isParentThirdParty) {
    target.mTrackingPrincipal = aPrincipal;
    target.mTopLevelWindowId = aParentContext->GetCurrentInnerWindowId();
  } else {
    if (behavior == nsICookieService::BEHAVIOR_REJECT_TRACKER &&
        !parentWindowContext->GetIsThirdPartyTrackingResourceWindow()) {
      LOG(("Our window isn't a third-party tracking window"));
      return Err(Decision::eDenied);
    }

    target.mTopLevelWindowId =
        AntiTrackingUtils::GetTopLevelAntiTrackingWindowId(aParentContext);

    nsAutoCString trackingOrigin;
    if (!AntiTrackingUtils::GetPrincipalAndTrackingOrigin(
            aParentContext, getter_AddRefs(target.mTrackingPrincipal),
            trackingOrigin)) {
      LOG(
          ("Error while computing the parent principal and tracking origin, "
           "bailing out early"));
      return Err(Decision::eDenied);
    }
  }

  if (NS_WARN_IF(!target.mTopLevelWindowId)) {
    LOG(("Top-level window id not found, bailing out early"));
    return Err(Decision::eDenied);
  }
  return target;
}

}  // namespace

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessRequestPromise>
StorageAccessAPIHelper::DecideStorageAccessRequestOnParentProcess(
    WindowGlobalParent* aRequester,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    nsIPrincipal* aTrackingPrincipal, bool aHasUserActivation,
    bool aRequireUserActivation, bool aFrameOnly,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(aRequester);
  using Result = StorageAccessRequestResult;
  auto resolve = [](Result aResult) {
    return StorageAccessRequestPromise::CreateAndResolve(aResult, __func__);
  };

  RefPtr<dom::CanonicalBrowsingContext> requesterContext =
      aRequester->GetBrowsingContext();
  if (!requesterContext) {
    return resolve(Result::eDenied);
  }
  // The popup of the opener heuristic usually closes itself right after the
  // interaction, so only the two APIs need a live, current window.
  if (aReason != ContentBlockingNotifier::eOpenerAfterUserInteraction &&
      (requesterContext->IsDiscarded() ||
       requesterContext->GetCurrentWindowGlobal() != aRequester)) {
    LOG(("The requesting window is gone, bailing out early"));
    return resolve(Result::eDenied);
  }
  WindowGlobalParent* top = aRequester->TopWindowContext();
  if (!top) {
    return resolve(Result::eDenied);
  }

  RefPtr<BrowsingContext> parentContext;
  nsCOMPtr<nsIPrincipal> trackingPrincipal;
  switch (aReason) {
    case ContentBlockingNotifier::eStorageAccessAPI:
      parentContext = requesterContext;
      trackingPrincipal = aRequester->DocumentPrincipal();
      break;
    case ContentBlockingNotifier::ePrivilegeStorageAccessForOriginAPI:
      if (!aTrackingPrincipal || aRequester->GetIsThirdPartyWindow()) {
        LOG(("Invalid privileged storage access request"));
        return resolve(Result::eDenied);
      }
      parentContext = requesterContext;
      trackingPrincipal = aTrackingPrincipal;
      break;
    case ContentBlockingNotifier::eOpenerAfterUserInteraction:
      // GetOpener() answers nothing once the popup itself is discarded, so
      // look the opener up by id.
      parentContext = BrowsingContext::Get(requesterContext->GetOpenerId());
      if (!parentContext || parentContext->IsDiscarded()) {
        LOG(("The popup has no opener, bailing out early"));
        return resolve(Result::eDenied);
      }
      trackingPrincipal = aRequester->DocumentPrincipal();
      break;
  }
  if (!trackingPrincipal) {
    return resolve(Result::eDenied);
  }

  // There are a couple of short-circuits available to the priveleged API.
  if (aReason == ContentBlockingNotifier::ePrivilegeStorageAccessForOriginAPI) {
    // If we have a cookie permission, or content blocking allowlist entry,
    // respect it, and bail out now.
    Maybe<bool> cookieResult = CheckCookiesPermittedDecidesStorageAccessAPI(
        aRequester->CookieJarSettings(), trackingPrincipal);
    if (cookieResult.isSome()) {
      return resolve(*cookieResult ? Result::eAllowedAutoGrant
                                   : Result::eDenied);
    }
    // If we have a previous Storage Access API grant, allow and bail out now.
    if (HasStoragePermissionInParent(top->DocumentPrincipal(),
                                     trackingPrincipal)) {
      return resolve(Result::eAllowedAutoGrant);
    }
  }

  auto target = ResolveStorageAccessGrantTarget(trackingPrincipal,
                                                parentContext, aReason);
  if (target.isErr()) {
    return resolve(target.unwrapErr());
  }

  if (IsMissingRequiredUserInteraction(parentContext,
                                       target.inspect().mTrackingPrincipal,
                                       aReason, aHadPriorUserInteraction)) {
    return resolve(Result::eDenied);
  }

  // The opener heuristic grants immediately.
  // The other two paths engage the permissions and prompt systems
  RefPtr<StorageAccessRequestPromise> grant;
  if (aReason == ContentBlockingNotifier::eOpenerAfterUserInteraction) {
    grant = resolve(Result::eAllowed);
  } else {
    if (aReason == ContentBlockingNotifier::eStorageAccessAPI) {
      uint32_t action = nsIPermissionManager::UNKNOWN_ACTION;
      (void)AntiTrackingUtils::TestStoragePermissionInParent(
          top->DocumentPrincipal(), trackingPrincipal, &action);
      if (action == nsIPermissionManager::DENY_ACTION) {
        return resolve(Result::eDenied);
      }
      if (action == nsIPermissionManager::ALLOW_ACTION) {
        grant = resolve(Result::eAllowed);
      }
    }
    if (!grant) {
      // The spec requires transient activation before a permission request.
      if (!aHasUserActivation && aRequireUserActivation) {
        return resolve(Result::eDeniedNoUserActivation);
      }
      grant = PromptForStorageAccessInParent(aRequester, trackingPrincipal,
                                             top->DocumentPrincipal(),
                                             aHasUserActivation, aFrameOnly);
    }
  }

  return grant->Then(
      GetCurrentSerialEventTarget(), __func__,
      [parentContext, target = target.unwrap(), aReason](
          const StorageAccessRequestPromise::ResolveOrRejectValue& aValue) {
        Result granted =
            aValue.IsResolve() ? aValue.ResolveValue() : Result::eDenied;
        if (granted != Result::eAllowed &&
            granted != Result::eAllowedAutoGrant) {
          return StorageAccessRequestPromise::CreateAndResolve(granted,
                                                               __func__);
        }
        return StoreStorageAccessGrantOnParentProcess(
            parentContext, target.mTopLevelWindowId, target.mTrackingPrincipal,
            aReason, granted);
      });
}

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessRequestPromise>
StorageAccessAPIHelper::SendStorageAccessRequest(
    nsPIDOMWindowInner* aInnerWindow, nsIPrincipal* aTrackingPrincipal,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    bool aHasUserActivation, bool aRequireUserActivation, bool aFrameOnly,
    bool aQueryOnly, const Maybe<bool>& aHadPriorUserInteraction) {
  using Result = StorageAccessRequestResult;
  RefPtr<dom::WindowGlobalChild> wgc =
      aInnerWindow ? aInnerWindow->GetWindowGlobalChild() : nullptr;
  if (!wgc || !wgc->CanSend()) {
    return StorageAccessRequestPromise::CreateAndResolve(Result::eDenied,
                                                         __func__);
  }
  return wgc
      ->SendRequestStorageAccess(aReason, aTrackingPrincipal,
                                 aHasUserActivation, aRequireUserActivation,
                                 aFrameOnly, aQueryOnly,
                                 aHadPriorUserInteraction)
      ->Then(GetCurrentSerialEventTarget(), __func__,
             [](const dom::WindowGlobalChild::RequestStorageAccessPromise::
                    ResolveOrRejectValue& aValue) {
               return StorageAccessRequestPromise::CreateAndResolve(
                   aValue.IsResolve() ? aValue.ResolveValue() : Result::eDenied,
                   __func__);
             });
}

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessRequestPromise>
StorageAccessAPIHelper::StoreStorageAccessGrantOnParentProcess(
    dom::BrowsingContext* aParentContext, uint64_t aTopLevelWindowId,
    nsIPrincipal* aTrackingPrincipal,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    StorageAccessRequestResult aGrant) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(aParentContext);
  MOZ_ASSERT(aTopLevelWindowId != 0);
  MOZ_ASSERT(aTrackingPrincipal);
  MOZ_ASSERT(aGrant == StorageAccessRequestResult::eAllowed ||
             aGrant == StorageAccessRequestResult::eAllowedAutoGrant);
  auto deny = [] {
    return StorageAccessRequestPromise::CreateAndResolve(
        StorageAccessRequestResult::eDenied, __func__);
  };

  if (aParentContext->IsDiscarded()) {
    return deny();
  }
  RefPtr<WindowGlobalParent> topWindow =
      WindowGlobalParent::GetByInnerWindowId(aTopLevelWindowId);
  if (!topWindow) {
    LOG(("Can't get window global parent"));
    return deny();
  }
  nsAutoCString trackingOrigin;
  if (NS_WARN_IF(
          NS_FAILED(aTrackingPrincipal->GetOriginNoSuffix(trackingOrigin)))) {
    return deny();
  }

  RecordGrantInParent(aParentContext, trackingOrigin, aReason);

  ContentBlockingNotifier::ReportUnblockingToConsole(
      aParentContext, NS_ConvertUTF8toUTF16(trackingOrigin), aReason);

  LOG(("Saving the permission: trackingOrigin=%s", trackingOrigin.get()));
  bool frameOnly = StaticPrefs::dom_storage_access_frame_only() &&
                   aReason == ContentBlockingNotifier::eStorageAccessAPI;

  // If the permission is granted on a first-party window, also have to update
  // the permission to all the other windows with the same tracking origin (in
  // the same tab), if any, only it is not a frame-only permission grant which
  // does not propogate.
  if (!frameOnly) {
    UpdateAllowAccessOnParentProcess(aParentContext, trackingOrigin);
  }

  uint64_t innerWindowId = aParentContext->GetCurrentInnerWindowId();
  nsCOMPtr<nsIPrincipal> trackingPrincipal = aTrackingPrincipal;

  return SaveAccessForOriginOnParentProcess(
             topWindow->DocumentPrincipal(), aTrackingPrincipal,
             aGrant == StorageAccessRequestResult::eAllowedAutoGrant
                 ? eAllowAutoGrant
                 : eAllow,
             frameOnly)
      ->Then(GetCurrentSerialEventTarget(), __func__,
             [aReason, aGrant, trackingPrincipal, innerWindowId,
              deny](ParentAccessGrantPromise::ResolveOrRejectValue&& aValue) {
               if (!aValue.IsResolve()) {
                 return deny();
               }
               // We only wish to observe user interaction in the case of a
               // "normal" requestStorageAccess grant. We do not observe user
               // interaction where the priveledged API is used. Acquiring
               // the storageAccessAPI permission for the first time will only
               // occur through the clicking accept on the doorhanger.
               if (aReason == ContentBlockingNotifier::eStorageAccessAPI) {
                 ContentBlockingUserInteraction::Observe(trackingPrincipal);
                 RefPtr<dom::WindowContext> windowContext =
                     dom::WindowContext::GetById(innerWindowId);
                 if (windowContext) {
                   (void)BounceTrackingProtection::RecordUserActivation(
                       windowContext);
                 }
               }
               return StorageAccessRequestPromise::CreateAndResolve(aGrant,
                                                                    __func__);
             });
}

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::AllowAccessForHelper(
    nsIPrincipal* aPrincipal, dom::BrowsingContext* aParentContext,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    nsCOMPtr<nsIPrincipal>* aTrackingPrincipal, nsACString& aTrackingOrigin,
    uint64_t* aTopLevelWindowId, uint32_t* aBehavior) {
  MOZ_ASSERT(aParentContext);
  MOZ_ASSERT(aTrackingPrincipal);
  MOZ_ASSERT(aTopLevelWindowId);
  MOZ_ASSERT(aBehavior);

  switch (aReason) {
    case ContentBlockingNotifier::eOpenerAfterUserInteraction:
      if (!StaticPrefs::privacy_antitracking_enableWebcompat() ||
          !StaticPrefs::
              privacy_restrict3rdpartystorage_heuristic_opened_window_after_interaction()) {
        LOG(
            ("Bailing out early because the window open after interaction "
             "heuristic is disabled by pref"));
        return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                    __func__);
      }
      break;
    default:
      break;
  }

  if (MOZ_LOG_TEST(gAntiTrackingLog, mozilla::LogLevel::Debug)) {
    nsAutoCString origin;
    aPrincipal->GetOriginNoSuffix(origin);
    LOG(("Adding a first-party storage exception for %s, triggered by %s",
         PromiseFlatCString(origin).get(),
         AntiTrackingUtils::GrantedReasonToString(aReason).get()));
  }

  RefPtr<dom::WindowContext> parentWindowContext =
      aParentContext->GetCurrentWindowContext();
  if (!parentWindowContext) {
    LOG(
        ("No window context found for our parent browsing context, bailing out "
         "early"));
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  if (parentWindowContext->GetCookieBehavior().isNothing()) {
    LOG(
        ("No cookie behaviour found for our parent window context, bailing "
         "out early"));
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  // Only add storage permission when there is a reason to do so.
  *aBehavior = *parentWindowContext->GetCookieBehavior();
  if (!CookieJarSettings::IsRejectThirdPartyContexts(*aBehavior)) {
    LOG(
        ("Disabled by network.cookie.cookieBehavior pref (%d), bailing out "
         "early",
         *aBehavior));
    return StorageAccessPermissionGrantPromise::CreateAndResolve(
        eAllowAutoGrant, __func__);
  }

  MOZ_ASSERT(*aBehavior == nsICookieService::BEHAVIOR_REJECT_TRACKER ||
             *aBehavior == nsICookieService::BEHAVIOR_PARTITION_FOREIGN);

  // No need to continue when we are already in the allow list.
  if (parentWindowContext->GetIsOnContentBlockingAllowList()) {
    return StorageAccessPermissionGrantPromise::CreateAndResolve(
        eAllowAutoGrant, __func__);
  }

  // Make sure storage access isn't disabled
  if (!aParentContext->IsTopContent() &&
      AntiTrackingUtils::StorageAccessSandboxed(
          aParentContext->GetSandboxFlags())) {
    LOG(("Our document is sandboxed"));
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  bool isParentThirdParty = parentWindowContext->GetIsThirdPartyWindow();

  LOG(("The current resource is %s-party",
       isParentThirdParty ? "third" : "first"));

  // We are a first party resource.
  if (!isParentThirdParty) {
    nsresult rv = aPrincipal->GetOriginNoSuffix(aTrackingOrigin);
    if (NS_WARN_IF(NS_FAILED(rv))) {
      LOG(("Can't get the origin from the URI"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }

    *aTrackingPrincipal = aPrincipal;
    *aTopLevelWindowId = aParentContext->GetCurrentInnerWindowId();
    if (NS_WARN_IF(!*aTopLevelWindowId)) {
      LOG(("Top-level storage area window id not found, bailing out early"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }

  } else {
    // We should be a 3rd party source.
    if (*aBehavior == nsICookieService::BEHAVIOR_REJECT_TRACKER &&
        !parentWindowContext->GetIsThirdPartyTrackingResourceWindow()) {
      LOG(("Our window isn't a third-party tracking window"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }

    if (!GetTopLevelWindowId(aParentContext,
                             // Don't request the ETP specific behaviour of
                             // allowing only singly-nested iframes here,
                             // because we are recording an allow permission.
                             nsICookieService::BEHAVIOR_ACCEPT,
                             *aTopLevelWindowId)) {
      LOG(("Error while retrieving the parent window id, bailing out early"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }

    // If we can't get the principal and tracking origin at this point, the
    // tracking principal will be gotten while running ::CompleteAllowAccessFor
    // in the parent.
    if (aParentContext->IsInProcess()) {
      if (!AntiTrackingUtils::GetPrincipalAndTrackingOrigin(
              aParentContext, getter_AddRefs(*aTrackingPrincipal),
              aTrackingOrigin)) {
        LOG(
            ("Error while computing the parent principal and tracking origin, "
             "bailing out early"));
        return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                    __func__);
      }
    }
  }

  // The only case that aParentContext is not in-process is when the heuristic
  // is triggered because of user interactions.
  MOZ_ASSERT_IF(
      !aParentContext->IsInProcess(),
      aReason == ContentBlockingNotifier::eOpenerAfterUserInteraction);

  return nullptr;
}

// We MAY need information that is only accessible in the parent,
// so we need to determine whether we can run it in the current process (in
// most of cases it should be a child process).
//
// We will follow below algorithm to decide if we can continue to run in
// the current process, otherwise, we need to ask the parent to continue
// the work.
// 1. Check if aParentContext is an in-process browsing context. If it isn't,
//    we cannot proceed in the content process because we need the
//    principal of the parent window. Otherwise, we go to step 2.
// 2. Check if the grant reason is ePrivilegeStorageAccessForOriginAPI. In
//    this case, we don't need to check the user interaction of the tracking
//    origin. So, we can proceed in the content process. Otherwise, go to
//    step 3.
// 2. tracking origin is not third-party with respect to the parent window
//    (aParentContext). This is because we need to test whether the user
//    has interacted with the tracking origin before, and this info is
//    not supposed to be seen from cross-origin processes.

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::AllowAccessForOnParentProcess(
    nsIPrincipal* aPrincipal, dom::BrowsingContext* aParentContext,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    const StorageAccessAPIHelper::PerformPermissionGrant& aPerformFinalChecks,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(aParentContext);

  uint32_t behavior;
  uint64_t topLevelWindowId;
  nsCOMPtr<nsIPrincipal> trackingPrincipal;
  nsAutoCString trackingOrigin;

  RefPtr<StorageAccessPermissionGrantPromise> returnPromise =
      AllowAccessForHelper(aPrincipal, aParentContext, aReason,
                           &trackingPrincipal, trackingOrigin,
                           &topLevelWindowId, &behavior);
  if (returnPromise) {
    return returnPromise;
  }

  return StorageAccessAPIHelper::CompleteAllowAccessForOnParentProcess(
      aParentContext, topLevelWindowId, trackingPrincipal, trackingOrigin,
      behavior, aReason, aPerformFinalChecks, aHadPriorUserInteraction);
}

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::AllowAccessForOnChildProcess(
    nsIPrincipal* aPrincipal, dom::BrowsingContext* aParentContext,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    const StorageAccessAPIHelper::PerformPermissionGrant& aPerformFinalChecks,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(XRE_IsContentProcess());
  MOZ_ASSERT(aParentContext);

  uint32_t behavior;
  uint64_t topLevelWindowId;
  nsCOMPtr<nsIPrincipal> trackingPrincipal;
  nsAutoCString trackingOrigin;

  RefPtr<StorageAccessPermissionGrantPromise> returnPromise =
      AllowAccessForHelper(aPrincipal, aParentContext, aReason,
                           &trackingPrincipal, trackingOrigin,
                           &topLevelWindowId, &behavior);
  if (returnPromise) {
    return returnPromise;
  }

  // We should run in the parent process when the tracking origin is
  // third-party with respect to it's parent window. This is because we can't
  // test if the user has interacted with the third-party origin in the child
  // process.
  if (aParentContext->IsInProcess()) {
    bool isThirdParty;
    nsCOMPtr<nsIPrincipal> principal =
        AntiTrackingUtils::GetPrincipal(aParentContext);
    if (!principal) {
      LOG(("Can't get the principal from the browsing context"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }
    (void)trackingPrincipal->IsThirdPartyPrincipal(principal, &isThirdParty);
    if (aReason ==
            ContentBlockingNotifier::ePrivilegeStorageAccessForOriginAPI ||
        !isThirdParty) {
      return StorageAccessAPIHelper::CompleteAllowAccessForOnChildProcess(
          aParentContext, topLevelWindowId, trackingPrincipal, trackingOrigin,
          behavior, aReason, aPerformFinalChecks, aHadPriorUserInteraction);
    }
  }

  // Only support PerformPermissionGrant when we run ::CompleteAllowAccessFor in
  // the same process. This callback is only used by eStorageAccessAPI,
  // which is always runned in the same process.
  MOZ_ASSERT(!aPerformFinalChecks);

  ContentChild* cc = ContentChild::GetSingleton();
  MOZ_ASSERT(cc);

  return cc
      ->SendCompleteAllowAccessFor(aParentContext, topLevelWindowId,
                                   trackingPrincipal, trackingOrigin, behavior,
                                   aReason, aHadPriorUserInteraction)
      ->Then(GetCurrentSerialEventTarget(), __func__,
             [](const ContentChild::CompleteAllowAccessForPromise::
                    ResolveOrRejectValue& aValue) {
               if (aValue.IsResolve() && aValue.ResolveValue().isSome()) {
                 return StorageAccessPermissionGrantPromise::CreateAndResolve(
                     aValue.ResolveValue().value(), __func__);
               }
               return StorageAccessPermissionGrantPromise::CreateAndReject(
                   false, __func__);
             });
}

// CompleteAllowAccessFor is used to process the remaining work in
// AllowAccessFor that may need to access information not accessible
// in the current process.
// This API supports running running in the child process and the
// parent process. When running in the child, aParentContext must be in-process.
//
// Here lists the possible cases based on our heuristics:
// 1. eStorageAccessAPI
//    aParentContext is the browsing context of the document that calls this
//    API, so it is always in-process. Since the tracking origin is the
//    document's origin, it's same-origin to the parent window.
//    CompleteAllowAccessFor runs in the same process as AllowAccessFor.
//
// 2. eOpenerAfterUserInteraction
//    aParentContext is the browsing context of the opener window, but
//    AllowAccessFor is called by the opened window. So as long as
//    aParentContext is not in-process, we should run in the parent.
//
// 3. ePrivilegeStorageAccessForOriginAPI
//    aParentContext is the browsing context of the top window which calls the
//    privilege API. So, it is always in-process. And we don't need to check the
//    user interaction permission for the tracking origin in this case. We can
//    run in the same process.
/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::CompleteAllowAccessForOnParentProcess(
    dom::BrowsingContext* aParentContext, uint64_t aTopLevelWindowId,
    nsIPrincipal* aTrackingPrincipal, const nsACString& aTrackingOrigin,
    uint32_t aCookieBehavior,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    const PerformPermissionGrant& aPerformFinalChecks,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(aParentContext);

  nsCOMPtr<nsIPrincipal> trackingPrincipal;
  nsAutoCString trackingOrigin;
  if (!aTrackingPrincipal) {
    // User interaction is the only case that tracking principal is not
    // available.
    MOZ_ASSERT(aReason == ContentBlockingNotifier::eOpenerAfterUserInteraction);

    if (!AntiTrackingUtils::GetPrincipalAndTrackingOrigin(
            aParentContext, getter_AddRefs(trackingPrincipal),
            trackingOrigin)) {
      LOG(
          ("Error while computing the parent principal and tracking origin, "
           "bailing out early"));
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }
  } else {
    trackingPrincipal = aTrackingPrincipal;
    trackingOrigin = aTrackingOrigin;
  }

  LOG(("Tracking origin is %s", PromiseFlatCString(trackingOrigin).get()));

  if (IsMissingRequiredUserInteraction(aParentContext, trackingPrincipal,
                                       aReason, aHadPriorUserInteraction)) {
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  // Ensure we can find the window before continuing, so we can safely
  // execute storePermission.
  if (aParentContext->IsInProcess() &&
      (!aParentContext->GetDOMWindow() ||
       !aParentContext->GetDOMWindow()->GetCurrentInnerWindow())) {
    LOG(
        ("No window found for our parent browsing context, bailing out "
         "early"));
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  RefPtr<dom::BrowsingContext> parentBC = aParentContext;
  auto storePermission = [parentBC, aTopLevelWindowId, trackingOrigin,
                          trackingPrincipal, aCookieBehavior,
                          aReason](StorageAccessPromptChoices aAllowMode)
      -> RefPtr<StorageAccessPermissionGrantPromise> {
    if (parentBC->IsDiscarded()) {
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }
    // We don't have the window, send an IPC to the content process that
    // owns the parent window.
    dom::ContentParent* cp = parentBC->Canonical()->GetContentParent();
    if (!cp) {
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }

    (void)cp->SendOnAllowAccessFor(parentBC, trackingOrigin, aCookieBehavior,
                                   aReason);

    // We can directly report here if we can know the origin of the top.
    ContentBlockingNotifier::ReportUnblockingToConsole(
        parentBC, NS_ConvertUTF8toUTF16(trackingOrigin), aReason);

    LOG(("Saving the permission: trackingOrigin=%s", trackingOrigin.get()));
    bool frameOnly = StaticPrefs::dom_storage_access_frame_only() &&
                     aReason == ContentBlockingNotifier::eStorageAccessAPI;

    uint64_t innerWindowId = parentBC->GetCurrentInnerWindowId();

    return SaveAccessForOriginOnParentProcess(aTopLevelWindowId, parentBC,
                                              trackingPrincipal, aAllowMode,
                                              frameOnly)
        ->Then(GetCurrentSerialEventTarget(), __func__,
               [aReason, trackingPrincipal, innerWindowId](
                   ParentAccessGrantPromise::ResolveOrRejectValue&& aValue) {
                 if (!aValue.IsResolve()) {
                   return StorageAccessPermissionGrantPromise::CreateAndReject(
                       false, __func__);
                 }
                 // We only wish to observe user interaction in the case of a
                 // "normal" requestStorageAccess grant. We do not observe user
                 // interaction where the priveledged API is used. Acquiring
                 // the storageAccessAPI permission for the first time will only
                 // occur through the clicking accept on the doorhanger.
                 if (aReason == ContentBlockingNotifier::eStorageAccessAPI) {
                   ContentBlockingUserInteraction::Observe(trackingPrincipal);
                   RefPtr<dom::WindowContext> windowContext =
                       dom::WindowContext::GetById(innerWindowId);
                   if (windowContext) {
                     (void)BounceTrackingProtection::RecordUserActivation(
                         windowContext);
                   }
                 }
                 return StorageAccessPermissionGrantPromise::CreateAndResolve(
                     StorageAccessAPIHelper::eAllow, __func__);
               });
  };

  if (aPerformFinalChecks) {
    return aPerformFinalChecks()->Then(
        GetCurrentSerialEventTarget(), __func__,
        [storePermission](
            StorageAccessPermissionGrantPromise::ResolveOrRejectValue&&
                aValue) {
          if (aValue.IsResolve()) {
            return storePermission(aValue.ResolveValue());
          }
          return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                      __func__);
        });
  }
  return storePermission(eAllow);
}

/* static */ RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::CompleteAllowAccessForOnChildProcess(
    dom::BrowsingContext* aParentContext, uint64_t aTopLevelWindowId,
    nsIPrincipal* aTrackingPrincipal, const nsACString& aTrackingOrigin,
    uint32_t aCookieBehavior,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason,
    const PerformPermissionGrant& aPerformFinalChecks,
    const Maybe<bool>& aHadPriorUserInteraction) {
  MOZ_ASSERT(XRE_IsContentProcess());
  MOZ_ASSERT(aParentContext);
  MOZ_ASSERT(aParentContext->IsInProcess());
  MOZ_ASSERT(aTrackingPrincipal);

  nsCOMPtr<nsIPrincipal> trackingPrincipal = aTrackingPrincipal;
  nsAutoCString trackingOrigin(aTrackingOrigin);

  LOG(("Tracking origin is %s", PromiseFlatCString(trackingOrigin).get()));

  if (IsMissingRequiredUserInteraction(aParentContext, trackingPrincipal,
                                       aReason, aHadPriorUserInteraction)) {
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  // Ensure we can find the window before continuing, so we can safely
  // execute storePermission.
  if (!aParentContext->GetDOMWindow() ||
      !aParentContext->GetDOMWindow()->GetCurrentInnerWindow()) {
    LOG(
        ("No window found for our parent browsing context, bailing out "
         "early"));
    return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                __func__);
  }

  RefPtr<dom::BrowsingContext> parentBC = aParentContext;
  auto storePermission = [parentBC, aTopLevelWindowId, trackingOrigin,
                          trackingPrincipal, aCookieBehavior,
                          aReason](StorageAccessPromptChoices aAllowMode)
      -> RefPtr<StorageAccessPermissionGrantPromise> {
    if (parentBC->IsDiscarded()) {
      return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                  __func__);
    }
    // Inform the window we granted permission for. This has to be done in the
    // window's process. As a child this is always the case.
    StorageAccessAPIHelper::OnAllowAccessFor(parentBC, trackingOrigin,
                                             aCookieBehavior, aReason);

    Maybe<ContentBlockingNotifier::StorageAccessPermissionGrantedReason>
        reportReason;
    // We can directly report here if we can know the origin of the top.
    if (parentBC->Top()->IsInProcess()) {
      ContentBlockingNotifier::ReportUnblockingToConsole(
          parentBC, NS_ConvertUTF8toUTF16(trackingOrigin), aReason);

      // Set the report reason to nothing if we've already reported.
      reportReason = Nothing();
    } else {
      // Set the report reason, so that we can know the reason when reporting
      // in the parent.
      reportReason.emplace(aReason);
    }

    ContentChild* cc = ContentChild::GetSingleton();
    MOZ_ASSERT(cc);

    LOG(
        ("Asking the parent process to save the permission for us: "
         "trackingOrigin=%s",
         trackingOrigin.get()));

    // This is not really secure, because here we have the content process
    // sending the request of storing a permission.
    bool frameOnly = StaticPrefs::dom_storage_access_frame_only() &&
                     aReason == ContentBlockingNotifier::eStorageAccessAPI;

    uint64_t innerWindowId = parentBC->GetCurrentInnerWindowId();

    return cc
        ->SendStorageAccessPermissionGrantedForOrigin(
            aTopLevelWindowId, parentBC, trackingPrincipal, trackingOrigin,
            aAllowMode, reportReason, frameOnly)
        ->Then(GetCurrentSerialEventTarget(), __func__,
               [aReason, trackingPrincipal, innerWindowId](
                   const ContentChild::
                       StorageAccessPermissionGrantedForOriginPromise::
                           ResolveOrRejectValue& aValue) {
                 if (aValue.IsResolve() && aValue.ResolveValue()) {
                   if (aReason == ContentBlockingNotifier::eStorageAccessAPI) {
                     ContentBlockingUserInteraction::Observe(trackingPrincipal);
                     RefPtr<dom::WindowContext> windowContext =
                         dom::WindowContext::GetById(innerWindowId);
                     if (windowContext) {
                       (void)BounceTrackingProtection::RecordUserActivation(
                           windowContext);
                     }
                   }
                   return StorageAccessPermissionGrantPromise::CreateAndResolve(
                       eAllow, __func__);
                 }
                 return StorageAccessPermissionGrantPromise::CreateAndReject(
                     false, __func__);
               });
  };

  if (aPerformFinalChecks) {
    return aPerformFinalChecks()->Then(
        GetCurrentSerialEventTarget(), __func__,
        [storePermission](
            StorageAccessPermissionGrantPromise::ResolveOrRejectValue&&
                aValue) {
          if (aValue.IsResolve()) {
            return storePermission(aValue.ResolveValue());
          }
          return StorageAccessPermissionGrantPromise::CreateAndReject(false,
                                                                      __func__);
        });
  }
  return storePermission(eAllow);
}

/* static */ void StorageAccessAPIHelper::OnAllowAccessFor(
    dom::BrowsingContext* aParentContext, const nsACString& aTrackingOrigin,
    uint32_t aCookieBehavior,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aReason) {
  MOZ_ASSERT(aParentContext->IsInProcess());

  // Let's inform the parent window.
  nsCOMPtr<nsPIDOMWindowInner> parentInner =
      AntiTrackingUtils::GetInnerWindow(aParentContext);
  if (NS_WARN_IF(!parentInner)) {
    return;
  }

  Document* doc = parentInner->GetExtantDoc();
  if (NS_WARN_IF(!doc)) {
    return;
  }

  if (!doc->GetChannel()) {
    return;
  }

  glean::contentblocking::storage_access_granted_count
      .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                   eStoragegranted)
      .Add();

  nsCOMPtr<nsIURI> trackingURI;
  nsresult rv = NS_NewURI(getter_AddRefs(trackingURI), aTrackingOrigin);
  if (NS_FAILED(rv)) {
    trackingURI = nullptr;
  }

  switch (aReason) {
    case ContentBlockingNotifier::StorageAccessPermissionGrantedReason::
        eStorageAccessAPI:
      glean::contentblocking::storage_access_granted_count
          .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                       eStorageaccessapi)
          .Add();
      if (trackingURI) {
        StorageAccessGrantTelemetryClassification::MaybeReportTracker(
            static_cast<uint16_t>(
                glean::contentblocking::StorageAccessGrantedCountLabel::
                    eStorageaccessapiCt),
            trackingURI);
      }
      break;
    case ContentBlockingNotifier::StorageAccessPermissionGrantedReason::
        eOpenerAfterUserInteraction:
      glean::contentblocking::storage_access_granted_count
          .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                       eOpenerafterui)
          .Add();
      if (trackingURI) {
        StorageAccessGrantTelemetryClassification::MaybeReportTracker(
            static_cast<uint16_t>(
                glean::contentblocking::StorageAccessGrantedCountLabel::
                    eOpenerafteruiCt),
            trackingURI);
      }
      break;
    default:
      break;
  }
  // Theoratically this can be done in the parent process. But right now,
  // we need the channel while notifying content blocking events, and
  // we don't have a trivial way to obtain the channel in the parent
  // via BrowsingContext. So we just ask the child to do the work.
  ContentBlockingNotifier::OnEvent(
      doc->GetChannel(), false,
      nsIWebProgressListener::STATE_COOKIES_BLOCKED_TRACKER, aTrackingOrigin,
      Some(aReason));
}

/* static */
RefPtr<mozilla::StorageAccessAPIHelper::ParentAccessGrantPromise>
StorageAccessAPIHelper::SaveAccessForOriginOnParentProcess(
    uint64_t aTopLevelWindowId, BrowsingContext* aParentContext,
    nsIPrincipal* aTrackingPrincipal, StorageAccessPromptChoices aAllowMode,
    bool aFrameOnly, uint64_t aExpirationTime) {
  MOZ_ASSERT(aTopLevelWindowId != 0);
  MOZ_ASSERT(aTrackingPrincipal);

  if (!aTrackingPrincipal || aTrackingPrincipal->IsSystemPrincipal() ||
      aTrackingPrincipal->GetIsNullPrincipal() ||
      aTrackingPrincipal->GetIsExpandedPrincipal()) {
    LOG(("aTrackingPrincipal is of invalid principal type"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  nsAutoCString trackingOrigin;
  nsresult rv = aTrackingPrincipal->GetOriginNoSuffix(trackingOrigin);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  RefPtr<WindowGlobalParent> wgp =
      WindowGlobalParent::GetByInnerWindowId(aTopLevelWindowId);
  if (!wgp) {
    LOG(("Can't get window global parent"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  // If the permission is granted on a first-party window, also have to update
  // the permission to all the other windows with the same tracking origin (in
  // the same tab), if any, only it is not a frame-only permission grant which
  // does not propogate.
  if (!aFrameOnly) {
    StorageAccessAPIHelper::UpdateAllowAccessOnParentProcess(aParentContext,
                                                             trackingOrigin);
  }

  return StorageAccessAPIHelper::SaveAccessForOriginOnParentProcess(
      wgp->DocumentPrincipal(), aTrackingPrincipal, aAllowMode, aFrameOnly,
      aExpirationTime);
}

/* static */
RefPtr<mozilla::StorageAccessAPIHelper::ParentAccessGrantPromise>
StorageAccessAPIHelper::SaveAccessForOriginOnParentProcess(
    nsIPrincipal* aParentPrincipal, nsIPrincipal* aTrackingPrincipal,
    StorageAccessPromptChoices aAllowMode, bool aFrameOnly,
    uint64_t aExpirationTime) {
  MOZ_ASSERT(XRE_IsParentProcess());
  MOZ_ASSERT(aAllowMode == eAllow || aAllowMode == eAllowAutoGrant);

  if (!aParentPrincipal || !aTrackingPrincipal) {
    LOG(("Invalid input arguments passed"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  };

  if (aTrackingPrincipal->IsSystemPrincipal() ||
      aTrackingPrincipal->GetIsNullPrincipal() ||
      aTrackingPrincipal->GetIsExpandedPrincipal()) {
    LOG(("aTrackingPrincipal is of invalid principal type"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  nsAutoCString trackingOrigin;
  nsresult rv = aTrackingPrincipal->GetOriginNoSuffix(trackingOrigin);
  if (NS_WARN_IF(NS_FAILED(rv))) {
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  LOG_PRIN(("Saving a first-party storage permission on %s for "
            "trackingOrigin=%s",
            _spec, trackingOrigin.get()),
           aParentPrincipal);

  if (NS_WARN_IF(!aParentPrincipal)) {
    // The child process is sending something wrong. Let's ignore it.
    LOG(("aParentPrincipal is null, bailing out early"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  RefPtr<PermissionManager> permManager = PermissionManager::GetInstance();
  if (NS_WARN_IF(!permManager)) {
    LOG(("Permission manager is null, bailing out early"));
    return ParentAccessGrantPromise::CreateAndReject(false, __func__);
  }

  // Remember that this pref is stored in seconds!
  uint32_t expirationType = nsIPermissionManager::EXPIRE_TIME;
  uint32_t expirationTime = aExpirationTime * 1000;
  int64_t when = (PR_Now() / PR_USEC_PER_MSEC) + expirationTime;

  uint32_t privateBrowsingId = 0;
  rv = aParentPrincipal->GetPrivateBrowsingId(&privateBrowsingId);
  if ((!NS_WARN_IF(NS_FAILED(rv)) && privateBrowsingId > 0) ||
      (aAllowMode == eAllowAutoGrant)) {
    // If we are coming from a private window or are automatically granting a
    // permission, make sure to store a session-only permission which won't
    // get persisted to disk.
    expirationType = nsIPermissionManager::EXPIRE_SESSION;
    when = 0;
  }

  nsAutoCString type;
  if (aFrameOnly) {
    bool success = AntiTrackingUtils::CreateStorageFramePermissionKey(
        aTrackingPrincipal, type);
    if (NS_WARN_IF(!success)) {
      return ParentAccessGrantPromise::CreateAndReject(false, __func__);
    }
  } else {
    AntiTrackingUtils::CreateStoragePermissionKey(trackingOrigin, type);
  }

  LOG(
      ("Computed permission key: %s, expiry: %u, proceeding to save in the "
       "permission manager",
       type.get(), expirationTime));

  rv = permManager->AddFromPrincipal(aParentPrincipal, type,
                                     nsIPermissionManager::ALLOW_ACTION,
                                     expirationType, when);
  (void)NS_WARN_IF(NS_FAILED(rv));

  if (StaticPrefs::privacy_antitracking_testing()) {
    nsCOMPtr<nsIObserverService> obs = services::GetObserverService();
    obs->NotifyObservers(nullptr, "antitracking-test-storage-access-perm-added",
                         nullptr);
  }

  if (NS_SUCCEEDED(rv) && (aAllowMode == eAllowAutoGrant)) {
    // Make sure temporary access grants do not survive more than 24 hours.
    TemporaryAccessGrantObserver::Create(permManager, aParentPrincipal, type);
  }

  LOG(("Result: %s", NS_SUCCEEDED(rv) ? "success" : "failure"));
  return ParentAccessGrantPromise::CreateAndResolve(rv, __func__);
}

// static
Maybe<bool>
StorageAccessAPIHelper::CheckCookiesPermittedDecidesStorageAccessAPI(
    nsICookieJarSettings* aCookieJarSettings,
    nsIPrincipal* aRequestingPrincipal) {
  MOZ_ASSERT(aCookieJarSettings);
  MOZ_ASSERT(aRequestingPrincipal);
  uint32_t cookiePermission = detail::CheckCookiePermissionForPrincipal(
      aCookieJarSettings, aRequestingPrincipal);
  if (cookiePermission == nsICookiePermission::ACCESS_ALLOW ||
      cookiePermission == nsICookiePermission::ACCESS_SESSION) {
    return Some(true);
  }

  if (cookiePermission == nsICookiePermission::ACCESS_DENY) {
    return Some(false);
  }

  if (ContentBlockingAllowList::Check(aCookieJarSettings)) {
    return Some(true);
  }
  return Nothing();
}

/* static */ RefPtr<MozPromise<Maybe<bool>, nsresult, true>>
StorageAccessAPIHelper::
    AsyncCheckCookiesPermittedDecidesStorageAccessAPIOnChildProcess(
        dom::BrowsingContext* aBrowsingContext,
        nsIPrincipal* aRequestingPrincipal) {
  MOZ_ASSERT(XRE_IsContentProcess());

  ContentChild* cc = ContentChild::GetSingleton();
  MOZ_ASSERT(cc);

  return cc
      ->SendTestCookiePermissionDecided(aBrowsingContext, aRequestingPrincipal)
      ->Then(
          GetCurrentSerialEventTarget(), __func__,
          [](const ContentChild::TestCookiePermissionDecidedPromise::
                 ResolveOrRejectValue& aPromise) {
            if (aPromise.IsResolve()) {
              return MozPromise<Maybe<bool>, nsresult, true>::CreateAndResolve(
                  aPromise.ResolveValue(), __func__);
            }
            return MozPromise<Maybe<bool>, nsresult, true>::CreateAndReject(
                NS_ERROR_UNEXPECTED, __func__);
          });
}

// static
Maybe<bool> StorageAccessAPIHelper::CheckBrowserSettingsDecidesStorageAccessAPI(
    nsICookieJarSettings* aCookieJarSettings, bool aThirdParty,
    bool aIsOnThirdPartySkipList, bool aIsThirdPartyTracker) {
  MOZ_ASSERT(aCookieJarSettings);
  uint32_t behavior = aCookieJarSettings->GetCookieBehavior();
  switch (behavior) {
    case nsICookieService::BEHAVIOR_ACCEPT:
      return Some(true);
    case nsICookieService::BEHAVIOR_REJECT_FOREIGN:
      if (!aThirdParty) {
        return Some(true);
      }
      return Some(false);
    case nsICookieService::BEHAVIOR_REJECT:
      return Some(false);
    case nsICookieService::BEHAVIOR_LIMIT_FOREIGN:
      if (!aThirdParty) {
        return Some(true);
      }
      return Some(false);
    case nsICookieService::BEHAVIOR_REJECT_TRACKER:
      if (!aIsThirdPartyTracker) {
        return Some(true);
      }
      if (aIsOnThirdPartySkipList) {
        return Some(true);
      }
      return Nothing();
    case nsICookieService::BEHAVIOR_PARTITION_FOREIGN:
      if (aIsOnThirdPartySkipList) {
        return Some(true);
      }
      return Nothing();
    default:
      MOZ_ASSERT_UNREACHABLE("Must not have undefined cookie behavior");
  }
  MOZ_ASSERT_UNREACHABLE("Must not have undefined cookie behavior");
  return Nothing();
}

// static
Maybe<bool> StorageAccessAPIHelper::CheckCallingContextDecidesStorageAccessAPI(
    Document* aDocument, bool aRequestingStorageAccess) {
  MOZ_ASSERT(aDocument);

  if (!aDocument->IsCurrentActiveDocument()) {
    return Some(false);
  }

  if (aRequestingStorageAccess) {
    // Perform a Permission Policy Request
    dom::PermissionsPolicy* policy = aDocument->PermissionsPolicy();
    MOZ_ASSERT(policy);

    if (!policy->AllowsFeature(u"storage-access"_ns,
                               dom::Optional<nsAString>())) {
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessPermissionsPolicy");
      return Some(false);
    }
  }

  RefPtr<BrowsingContext> bc = aDocument->GetBrowsingContext();
  if (!bc) {
    return Some(false);
  }

  // Check if NodePrincipal is not null
  if (!aDocument->NodePrincipal()) {
    return Some(false);
  }

  // If the document doesn't have a secure context, reject. The Static Pref is
  // used to pass existing tests that do not fulfil this check.
  if (StaticPrefs::dom_storage_access_dont_grant_insecure_contexts() &&
      !aDocument->NodePrincipal()->GetIsOriginPotentiallyTrustworthy()) {
    // Report the error to the console if we are requesting access
    if (aRequestingStorageAccess) {
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessNotSecureContext");
    }
    return Some(false);
  }

  // If the document has a null origin, reject.
  if (aDocument->NodePrincipal()->GetIsNullPrincipal()) {
    // Report an error to the console for this case if we are requesting access
    if (aRequestingStorageAccess) {
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessNullPrincipal");
    }
    return Some(false);
  }

  if (!AntiTrackingUtils::IsThirdPartyDocument(aDocument)) {
    return Some(true);
  }

  if (aDocument->IsTopLevelContentDocument()) {
    return Some(true);
  }

  if (aRequestingStorageAccess) {
    if (AntiTrackingUtils::StorageAccessSandboxed(
            aDocument->GetSandboxFlags())) {
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessSandboxed");
      return Some(false);
    }
  }
  return Nothing();
}

// static
Maybe<bool>
StorageAccessAPIHelper::CheckSameSiteCallingContextDecidesStorageAccessAPI(
    dom::Document* aDocument, bool aRequireUserActivation) {
  MOZ_ASSERT(aDocument);
  if (aRequireUserActivation) {
    if (!aDocument->HasValidTransientUserGestureActivation()) {
      // Report an error to the console for this case
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessUserGesture");
      return Some(false);
    }
  }

  if (AntiTrackingUtils::IsThirdPartyDocument(aDocument)) {
    return Some(false);
  }

  // If the document has a null origin, reject.
  if (aDocument->NodePrincipal()->GetIsNullPrincipal()) {
    // Report an error to the console for this case
    nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                    nsLiteralCString("requestStorageAccess"),
                                    aDocument, PropertiesFile::DOM_PROPERTIES,
                                    "RequestStorageAccessNullPrincipal");
    return Some(false);
  }
  return Maybe<bool>();
}

// static
Maybe<bool>
StorageAccessAPIHelper::CheckExistingPermissionDecidesStorageAccessAPI(
    dom::Document* aDocument, bool aRequestingStorageAccess) {
  MOZ_ASSERT(aDocument);
  if (AntiTrackingUtils::StorageAccessSandboxed(aDocument->GetSandboxFlags())) {
    if (aRequestingStorageAccess) {
      nsContentUtils::ReportToConsole(nsIScriptError::errorFlag,
                                      nsLiteralCString("requestStorageAccess"),
                                      aDocument, PropertiesFile::DOM_PROPERTIES,
                                      "RequestStorageAccessSandboxed");
    }
    return Some(false);
  }
  if (aDocument->UsingStorageAccess()) {
    return Some(true);
  }
  return Nothing();
}

// static
RefPtr<StorageAccessAPIHelper::StorageAccessPermissionGrantPromise>
StorageAccessAPIHelper::RequestStorageAccessAsyncHelper(
    dom::Document* aDocument, nsPIDOMWindowInner* aInnerWindow,
    dom::BrowsingContext* aBrowsingContext, nsIPrincipal* aPrincipal,
    bool aHasUserInteraction, bool aRequireUserInteraction, bool aFrameOnly,
    ContentBlockingNotifier::StorageAccessPermissionGrantedReason aNotifier,
    bool aRequireGrant) {
  MOZ_ASSERT(aDocument);
  MOZ_ASSERT(XRE_IsContentProcess());

  if (!aRequireGrant) {
    // Try to allow access for the given principal.
    return StorageAccessAPIHelper::AllowAccessForOnChildProcess(
        aPrincipal, aBrowsingContext, aNotifier);
  }

  RefPtr<nsIPrincipal> principal(aPrincipal);

  // This is a lambda function that has some variables bound to it. It will be
  // called later in CompleteAllowAccessFor inside of AllowAccessFor.
  auto performPermissionGrant = aDocument->CreatePermissionGrantPromise(
      aInnerWindow, principal, aHasUserInteraction, aRequireUserInteraction,
      aFrameOnly);

  // Try to allow access for the given principal.
  return StorageAccessAPIHelper::AllowAccessForOnChildProcess(
      principal, aBrowsingContext, aNotifier, performPermissionGrant);
}

/* static */
void StorageAccessAPIHelper::UpdateAllowAccessOnParentProcess(
    BrowsingContext* aParentContext, const nsACString& aTrackingOrigin) {
  MOZ_ASSERT(XRE_IsParentProcess());

  nsAutoCString topKey;
  nsCOMPtr<nsIPrincipal> topPrincipal =
      AntiTrackingUtils::GetPrincipal(aParentContext->Top());
  PermissionManager::GetKeyForPrincipal(topPrincipal, false, true, topKey);

  // Propagate the storage permission to same-origin frames in the same
  // agent-cluster.
  for (const auto& topContext : aParentContext->Group()->Toplevels()) {
    if (topContext != aParentContext->Top()) {
      nsCOMPtr<nsIPrincipal> principal =
          AntiTrackingUtils::GetPrincipal(topContext);
      if (!principal) {
        continue;
      }

      nsAutoCString key;
      PermissionManager::GetKeyForPrincipal(principal, false, true, key);
      // Make sure we only apply to frames that have the same top-level.
      if (topKey != key) {
        continue;
      }
    }

    topContext->PreOrderWalk([&](BrowsingContext* aContext) {
      WindowGlobalParent* wgp = aContext->Canonical()->GetCurrentWindowGlobal();
      if (!wgp) {
        return;
      }

      nsAutoCString origin;
      AntiTrackingUtils::GetPrincipalAndTrackingOrigin(aContext, nullptr,
                                                       origin);
      if (aTrackingOrigin == origin) {
        (void)wgp->SendSaveStorageAccessPermissionGranted();
      }
    });
  }
}

NS_IMPL_ISUPPORTS(StorageAccessGrantTelemetryClassification,
                  nsIUrlClassifierFeatureCallback);

StorageAccessGrantTelemetryClassification::
    StorageAccessGrantTelemetryClassification(uint16_t aType)
    : mType(aType) {}

// static
void StorageAccessGrantTelemetryClassification::MaybeReportTracker(
    uint16_t aType, nsIURI* aURI) {
  MOZ_ASSERT(aURI);
  nsresult rv = NS_OK;
  nsCOMPtr<nsIURIClassifier> uriClassifier =
      do_GetService(NS_URICLASSIFIERSERVICE_CONTRACTID, &rv);
  NS_ENSURE_SUCCESS_VOID(rv);
  NS_ENSURE_TRUE_VOID(uriClassifier);

  const nsTArray<nsCString>& featureNames =
      GetClassifierFeatureNamesForTrackers();

  RefPtr<StorageAccessGrantTelemetryClassification> classification =
      new StorageAccessGrantTelemetryClassification(aType);

  rv = uriClassifier->AsyncClassifyLocalWithFeatureNames(
      aURI, featureNames, nsIUrlClassifierFeature::blocklist, classification);
  (void)NS_WARN_IF(NS_FAILED(rv));
}

// nsIUrlClassifierFeatureCallback
NS_IMETHODIMP
StorageAccessGrantTelemetryClassification::OnClassifyComplete(
    const nsTArray<RefPtr<nsIUrlClassifierFeatureResult>>& aResults) {
  // If this URI is classified as a tracker, increment that category and the
  // base value.
  if (!aResults.IsEmpty()) {
    // Because of compilation errors importing glean headers, we cannot use
    // glean::contentblocking::StorageAccessGrantedCountLabel as the parameter
    // to this constructor directly, so we do the next best thing and use its
    // base type and make sure we don't go over the maximum defined value
    if (static_cast<uint16_t>(glean::contentblocking::
                                  StorageAccessGrantedCountLabel::e__Other__) <
        mType) {
      mType = static_cast<uint16_t>(
          glean::contentblocking::StorageAccessGrantedCountLabel::e__Other__);
    }
    glean::contentblocking::StorageAccessGrantedCountLabel type{mType};
    glean::contentblocking::storage_access_granted_count
        .EnumGet(glean::contentblocking::StorageAccessGrantedCountLabel::
                     eStoragegrantedCt)
        .Add();
    glean::contentblocking::storage_access_granted_count.EnumGet(type).Add();
  }
  return NS_OK;
}
