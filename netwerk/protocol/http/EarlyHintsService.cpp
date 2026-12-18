/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "EarlyHintsService.h"

#include <algorithm>
#include <utility>

#include "EarlyHintPreconnect.h"
#include "EarlyHintPreloader.h"
#include "LoadContextInfo.h"
#include "mozilla/Components.h"
#include "mozilla/PreloadHashKey.h"
#include "mozilla/StaticPrefs_network.h"
#include "mozilla/StoragePrincipalHelper.h"
#include "mozilla/dom/Element.h"
#include "mozilla/dom/LinkStyle.h"
#include "mozilla/net/document_head_scan.h"
#include "nsContentUtils.h"
#include "nsICacheStorage.h"
#include "nsICacheStorageService.h"
#include "nsIChannel.h"
#include "nsICookieJarSettings.h"
#include "nsILoadInfo.h"
#include "nsIPrincipal.h"
#include "nsIScriptSecurityManager.h"
#include "nsNetUtil.h"
#include "nsString.h"

namespace mozilla::net {

namespace {

constexpr size_t kMaxDocumentHints = 16;

// Copies a hint from the Rust scanner, whose bytes are only valid during the
// callback.
void AppendRustHint(void* aHints, const DocumentHeadHint* aHint) {
  auto toString = [](const DocumentHeadBytes& aBytes) {
    return NS_ConvertUTF8toUTF16(AsChars(Span(aBytes.data, aBytes.len)));
  };
  auto copyOptional = [&](const DocumentHeadBytes& aBytes, nsString& aOut) {
    if (aBytes.data) {
      aOut = toString(aBytes);
    }
  };
  PreloadHint hint;
  hint.mBlocking = aHint->kind == DocumentHeadHintKind::Stylesheet;
  if (aHint->kind == DocumentHeadHintKind::Script) {
    hint.mInitiatorType.AssignLiteral(u"script");
  } else {
    hint.mInitiatorType.AssignLiteral(u"link");
  }
  LinkHeader& link = hint.mLink;
  link.mRel.AssignLiteral(u"preload");
  link.mHref = toString(aHint->href);
  link.mAs = toString(aHint->as_type);
  copyOptional(aHint->srcset, link.mSrcset);
  copyOptional(aHint->cross_origin, link.mCrossOrigin);
  copyOptional(aHint->referrer_policy, link.mReferrerPolicy);
  copyOptional(aHint->integrity, link.mIntegrity);
  copyOptional(aHint->fetch_priority, link.mFetchPriority);
  copyOptional(aHint->preload_type, link.mType);
  static_cast<nsTArray<PreloadHint>*>(aHints)->AppendElement(std::move(hint));
}

bool IsInHttpCache(const LinkHeader& aLink, nsIURI* aBaseURI,
                   const OriginAttributes& aOriginAttributes) {
  nsCOMPtr<nsIURI> uri;
  if (NS_FAILED(aLink.NewResolveHref(getter_AddRefs(uri), aBaseURI))) {
    return false;
  }
  nsCOMPtr<nsICacheStorageService> service =
      components::CacheStorage::Service();
  if (!service) {
    return false;
  }
  // The load is anonymous, and so uses the anonymous cache storage, only for
  // crossorigin=anonymous to another origin.
  bool anonymous =
      dom::Element::StringToCORSMode(aLink.mCrossOrigin) == CORS_ANONYMOUS &&
      NS_FAILED(nsContentUtils::GetSecurityManager()->CheckSameOriginURI(
          aBaseURI, uri, false, false));
  RefPtr<LoadContextInfo> info =
      GetLoadContextInfo(anonymous, aOriginAttributes);
  nsCOMPtr<nsICacheStorage> storage;
  if (NS_FAILED(service->DiskCacheStorage(info, getter_AddRefs(storage)))) {
    return false;
  }
  // This only consults the in-memory entry tables and cache index; it doesn't
  // block on disk I/O.
  bool exists = false;
  return NS_SUCCEEDED(storage->Exists(uri, ""_ns, &exists)) && exists;
}

}  // namespace

/* static */
bool EarlyHintsService::ScanDocumentHead(const nsACString& aData,
                                         const nsACString& aCharset,
                                         nsTArray<PreloadHint>& aHints) {
  size_t room =
      kMaxDocumentHints - std::min(kMaxDocumentHints, size_t(aHints.Length()));
  return document_head_scan(
      reinterpret_cast<const uint8_t*>(aData.BeginReading()), aData.Length(),
      reinterpret_cast<const uint8_t*>(aCharset.BeginReading()),
      aCharset.Length(), room, AppendRustHint, &aHints);
}

EarlyHintsService::EarlyHintsService()
    : mOngoingEarlyHints(new OngoingEarlyHints()) {}

// implementing the destructor in the .cpp file to allow EarlyHintsService.h
// not to include EarlyHintPreloader.h, decoupling the two files and hopefully
// allow faster compile times
EarlyHintsService::~EarlyHintsService() = default;

void EarlyHintsService::EarlyHint(
    const nsACString& aLinkHeader, nsIURI* aBaseURI, nsIChannel* aChannel,
    const nsACString& aReferrerPolicy, const nsACString& aCSPHeader,
    const nsACString& aConnectionAllowlistHeader,
    dom::CanonicalBrowsingContext* aLoadingBrowsingContext) {
  mEarlyHintsCount++;
  if (mFirstEarlyHint.isNothing()) {
    mFirstEarlyHint.emplace(TimeStamp::NowLoRes());
  } else {
    // Only allow one early hint response with link headers. See
    // https://html.spec.whatwg.org/multipage/semantics.html#early-hints
    // > Note: Only the first early hint response served during the navigation
    // > is handled, and it is discarded if it is succeeded by a cross-origin
    // > redirect.
    return;
  }

  // TODO: find out why LinkHeaderParser uses utf16 and check if it can be
  //       changed to utf8
  nsTArray<PreloadHint> hints;
  for (auto& link : ParseLinkHeader(NS_ConvertUTF8toUTF16(aLinkHeader))) {
    hints.AppendElement(PreloadHint{std::move(link)});
  }
  ProcessLinks(hints, aBaseURI, aChannel, aReferrerPolicy, aCSPHeader,
               aConnectionAllowlistHeader, aLoadingBrowsingContext,
               /* aDeferOpen */ false);
}

void EarlyHintsService::DocumentHints(
    const nsTArray<PreloadHint>& aHints, nsIURI* aBaseURI, nsIChannel* aChannel,
    const nsACString& aReferrerPolicy, const nsACString& aCSPHeader,
    const nsACString& aConnectionAllowlistHeader,
    dom::CanonicalBrowsingContext* aLoadingBrowsingContext) {
  bool skipCached =
      StaticPrefs::network_early_hints_from_document_skip_cached();
  OriginAttributes attrs;
  if (skipCached) {
    StoragePrincipalHelper::GetOriginAttributesForNetworkState(aChannel, attrs);
  }
  nsTArray<PreloadHint> hints;
  for (const auto& hint : aHints) {
    if (!skipCached || !IsInHttpCache(hint.mLink, aBaseURI, attrs)) {
      hints.AppendElement(hint);
    }
  }
  std::stable_sort(hints.begin(), hints.end(),
                   [](const PreloadHint& aA, const PreloadHint& aB) {
                     return aA.mBlocking && !aB.mBlocking;
                   });
  ProcessLinks(hints, aBaseURI, aChannel, aReferrerPolicy, aCSPHeader,
               aConnectionAllowlistHeader, aLoadingBrowsingContext,
               /* aDeferOpen */ true);
}

void EarlyHintsService::ProcessLinks(
    const nsTArray<PreloadHint>& aHints, nsIURI* aBaseURI, nsIChannel* aChannel,
    const nsACString& aReferrerPolicy, const nsACString& aCSPHeader,
    const nsACString& aConnectionAllowlistHeader,
    dom::CanonicalBrowsingContext* aLoadingBrowsingContext, bool aDeferOpen) {
  nsCOMPtr<nsILoadInfo> loadInfo = aChannel->LoadInfo();
  // We only follow Early Hints sent on the main document. Make sure that we got
  // the main document channel here.
  if (loadInfo->GetExternalContentPolicyType() !=
      ExtContentPolicy::TYPE_DOCUMENT) {
    MOZ_ASSERT(false, "Early Hint on non-document channel");
    return;
  }
  nsCOMPtr<nsIPrincipal> principal;
  // We want to set the top-level document as the triggeringPrincipal for the
  // load of the sub-resources (image, font, fetch, script, style, fetch and in
  // the future maybe more). We can't use the `triggeringPrincipal` of the main
  // document channel, because it is the `systemPrincipal` for user initiated
  // loads. Same for the `LoadInfo::FindPrincipalToInherit(aChannel)`.
  //
  // On 3xx redirects of the main document to cross site locations, all Early
  // Hint preloads get cancelled as specified in the whatwg spec:
  //
  //   Note: Only the first early hint response served during the navigation is
  //   handled, and it is discarded if it is succeeded by a cross-origin
  //   redirect. [1]
  //
  // Therefore the channel doesn't need to change the principal for any reason
  // and has the correct principal for the whole lifetime.
  //
  // [1]: https://html.spec.whatwg.org/multipage/semantics.html#early-hints
  nsresult rv = nsContentUtils::GetSecurityManager()->GetChannelResultPrincipal(
      aChannel, getter_AddRefs(principal));
  NS_ENSURE_SUCCESS_VOID(rv);

  nsCOMPtr<nsICookieJarSettings> cookieJarSettings;
  if (NS_FAILED(
          loadInfo->GetCookieJarSettings(getter_AddRefs(cookieJarSettings)))) {
    return;
  }

  // Stylesheets and scripts that block the document are opened right away
  // even with aDeferOpen, since it can't be shown before they're loaded.
  auto blocksDocument = [](bool aBlocking, const nsAString& aInitiatorType) {
    return aBlocking || aInitiatorType.EqualsLiteral("script");
  };
  bool openAnyNow = !aDeferOpen;
  for (const auto& hint : aHints) {
    openAnyNow |= blocksDocument(hint.mBlocking, hint.mInitiatorType);
  }
  // Preloads are only started if the policies can be parsed.
  Result<Maybe<dom::ClientInfo>, nsresult> policyClientInfo =
      Maybe<dom::ClientInfo>();
  if (openAnyNow) {
    policyClientInfo = EarlyHintPreloader::PolicyClientInfo(
        principal, aBaseURI, aCSPHeader, aConnectionAllowlistHeader);
  }
  bool anyDeferred = false;
  auto maybePreload = [&](const PreloadHint& aHint, bool aIsModulepreload,
                          bool aBlocking, const nsAString& aInitiatorType) {
    if (policyClientInfo.isOk()) {
      bool defer = aDeferOpen && !blocksDocument(aBlocking, aInitiatorType);
      anyDeferred |= defer;
      EarlyHintPreloader::MaybeCreateAndInsertPreload(
          mOngoingEarlyHints, aHint.mLink, aBaseURI, principal,
          cookieJarSettings, aReferrerPolicy, policyClientInfo.inspect(),
          loadInfo->GetBrowsingContextID(), aLoadingBrowsingContext,
          aIsModulepreload, aBlocking, aInitiatorType, defer);
    }
  };

  for (const auto& hint : aHints) {
    const LinkHeader& linkHeader = hint.mLink;
    // Hints found in the document aren't Early Hints, and are left out of the
    // Early Hints link type telemetry.
    auto addLinkType = [&](uint32_t aLinkType) {
      if (hint.mInitiatorType.IsEmpty()) {
        mLinkType |= aLinkType;
      }
    };
    if (linkHeader.mRel.LowerCaseEqualsLiteral("preconnect")) {
      addLinkType(dom::LinkStyle::ePRECONNECT);
      OriginAttributes originAttributes;
      StoragePrincipalHelper::GetOriginAttributesForNetworkState(
          aChannel, originAttributes);
      EarlyHintPreconnect::MaybePreconnect(linkHeader, aBaseURI,
                                           std::move(originAttributes));
    } else if (linkHeader.mRel.LowerCaseEqualsLiteral("preload")) {
      addLinkType(dom::LinkStyle::ePRELOAD);
      maybePreload(hint, false, hint.mBlocking, hint.mInitiatorType);
    } else if (linkHeader.mRel.LowerCaseEqualsLiteral("modulepreload")) {
      addLinkType(dom::LinkStyle::eMODULE_PRELOAD);
      maybePreload(hint, true, false, u""_ns);
    } else if (linkHeader.mRel.LowerCaseEqualsLiteral(
                   "compression-dictionary")) {
      addLinkType(dom::LinkStyle::eCOMPRESSION_DICTIONARY);
      maybePreload(hint, true, false, u""_ns);
    }
  }

  if (anyDeferred) {
    mOpenDeferred = [ongoing = mOngoingEarlyHints, principal,
                     baseURI = nsCOMPtr<nsIURI>(aBaseURI),
                     csp = nsCString(aCSPHeader),
                     allowlist = nsCString(aConnectionAllowlistHeader)]() {
      Result<Maybe<dom::ClientInfo>, nsresult> policyClientInfo =
          EarlyHintPreloader::PolicyClientInfo(principal, baseURI, csp,
                                               allowlist);
      ongoing->OpenDeferred(
          policyClientInfo.isOk() ? &policyClientInfo.inspect() : nullptr);
    };
  }
}

void EarlyHintsService::OpenDeferredPreloads() {
  if (std::function<void()> open = std::exchange(mOpenDeferred, nullptr)) {
    open();
  }
}

void EarlyHintsService::Cancel(const nsACString& aReason) {
  mOpenDeferred = nullptr;
  Reset();
  mOngoingEarlyHints->CancelAll(aReason);
}

void EarlyHintsService::RegisterLinksAndGetConnectArgs(
    dom::ContentParentId aCpId, uint64_t aBrowserId,
    nsTArray<EarlyHintConnectArgs>& aOutLinks) {
  mOngoingEarlyHints->RegisterLinksAndGetConnectArgs(aCpId, aBrowserId,
                                                     aOutLinks);
}

void EarlyHintsService::Reset() {
  if (mEarlyHintsCount == 0) {
    return;
  }
  // Reset telemetry counters and timestamps.
  mEarlyHintsCount = 0;
  mFirstEarlyHint = Nothing();
}

}  // namespace mozilla::net
