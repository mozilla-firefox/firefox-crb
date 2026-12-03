/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestInfo.h"

#include <algorithm>

#include "mozilla/BasePrincipal.h"
#include "mozilla/dom/WebExtensionPolicyBinding.h"
#include "mozilla/extensions/WebExtensionPolicy.h"
#include "nsINestedURI.h"
#include "nsIPrincipal.h"
#include "nsNetUtil.h"

namespace mozilla::extensions {

using dom::MozContentPolicyType;

MozContentPolicyType ContentPolicyTypeFor(ExtContentPolicyType aType) {
  // Note: Please keep this function in sync with the external types in
  // nsIContentPolicy.idl
  switch (aType) {
    case ExtContentPolicy::TYPE_DOCUMENT:
      return MozContentPolicyType::Main_frame;
    case ExtContentPolicy::TYPE_SUBDOCUMENT:
      return MozContentPolicyType::Sub_frame;
    case ExtContentPolicy::TYPE_STYLESHEET:
      return MozContentPolicyType::Stylesheet;
    case ExtContentPolicy::TYPE_SCRIPT:
      return MozContentPolicyType::Script;
    case ExtContentPolicy::TYPE_IMAGE:
      return MozContentPolicyType::Image;
    case ExtContentPolicy::TYPE_OBJECT:
      return MozContentPolicyType::Object;
    case ExtContentPolicy::TYPE_XMLHTTPREQUEST:
      return MozContentPolicyType::Xmlhttprequest;
    // TYPE_FETCH returns xmlhttprequest for cross-browser compatibility.
    case ExtContentPolicy::TYPE_FETCH:
      return MozContentPolicyType::Xmlhttprequest;
    case ExtContentPolicy::TYPE_XSLT:
      return MozContentPolicyType::Xslt;
    case ExtContentPolicy::TYPE_PING:
      return MozContentPolicyType::Ping;
    case ExtContentPolicy::TYPE_BEACON:
      return MozContentPolicyType::Beacon;
    case ExtContentPolicy::TYPE_DTD:
      return MozContentPolicyType::Xml_dtd;
    case ExtContentPolicy::TYPE_FONT:
    case ExtContentPolicy::TYPE_UA_FONT:
      return MozContentPolicyType::Font;
    case ExtContentPolicy::TYPE_MEDIA:
      return MozContentPolicyType::Media;
    case ExtContentPolicy::TYPE_WEBSOCKET:
      return MozContentPolicyType::Websocket;
    case ExtContentPolicy::TYPE_CSP_REPORT:
      return MozContentPolicyType::Csp_report;
    case ExtContentPolicy::TYPE_IMAGESET:
      return MozContentPolicyType::Imageset;
    case ExtContentPolicy::TYPE_WEB_MANIFEST:
      return MozContentPolicyType::Web_manifest;
    case ExtContentPolicy::TYPE_SPECULATIVE:
      return MozContentPolicyType::Speculative;
    case ExtContentPolicy::TYPE_JSON:
      return MozContentPolicyType::Json;
    case ExtContentPolicy::TYPE_TEXT:
    case ExtContentPolicy::TYPE_PROXIED_WEBRTC_MEDIA:
    case ExtContentPolicy::TYPE_INVALID:
    case ExtContentPolicy::TYPE_OTHER:
    case ExtContentPolicy::TYPE_SAVEAS_DOWNLOAD:
    case ExtContentPolicy::TYPE_WEB_TRANSPORT:
    case ExtContentPolicy::TYPE_WEB_IDENTITY:
      break;
      // Do not add default: so that compilers can catch the missing case.
  }
  return MozContentPolicyType::Other;
}

static already_AddRefed<nsIURI> PrincipalURI(nsIPrincipal* aPrincipal) {
  nsCOMPtr<nsIURI> uri;
  if (aPrincipal && aPrincipal->GetIsContentPrincipal()) {
    (void)BasePrincipal::Cast(aPrincipal)->GetURI(getter_AddRefs(uri));
  }
  return uri.forget();
}

WebRequestInfo::WebRequestInfo(nsIChannel* aChannel)
    : mChannel(aChannel), mLoadInfo(aChannel->LoadInfo()) {}

MozContentPolicyType WebRequestInfo::Type() const {
  return ContentPolicyTypeFor(mLoadInfo->GetExternalContentPolicyType());
}

bool WebRequestInfo::IsPrivate() const {
  return mLoadInfo->GetOriginAttributes().IsPrivateBrowsing();
}

const URLInfo& WebRequestInfo::FinalURL() {
  if (mFinalURL.isNothing()) {
    nsCOMPtr<nsIURI> uri;
    NS_GetFinalChannelURI(mChannel, getter_AddRefs(uri));
    MOZ_ASSERT(uri);

    // If this is a view-source scheme, get the nested uri.
    while (uri && uri->SchemeIs("view-source")) {
      nsCOMPtr<nsINestedURI> nested = do_QueryInterface(uri);
      if (!nested) {
        break;
      }
      nested->GetInnerURI(getter_AddRefs(uri));
    }

    // If this is a WebSocket request, mangle the URL so that the scheme is
    // ws: or wss:, as appropriate.
    if (Type() == MozContentPolicyType::Websocket && uri &&
        (uri->SchemeIs("http") || uri->SchemeIs("https"))) {
      nsAutoCString spec;
      (void)uri->GetSpec(spec);
      spec.Replace(0, 4, "ws"_ns);
      (void)NS_NewURI(getter_AddRefs(uri), spec);
    }
    MOZ_RELEASE_ASSERT(uri);
    mFinalURL.emplace(uri.get(), true);
  }
  return mFinalURL.ref();
}

already_AddRefed<nsIURI> WebRequestInfo::DocumentURI() const {
  return PrincipalURI(mLoadInfo->GetLoadingPrincipal());
}

already_AddRefed<nsIURI> WebRequestInfo::OriginURI() const {
  return PrincipalURI(mLoadInfo->TriggeringPrincipal());
}

const URLInfo* WebRequestInfo::DocumentURL() {
  if (!mDocumentURLChecked) {
    mDocumentURLChecked = true;
    if (nsCOMPtr<nsIURI> uri = DocumentURI()) {
      mDocumentURL.emplace(uri.get(), true);
    }
  }
  return mDocumentURL.ptrOr(nullptr);
}

bool WebRequestInfo::CanModify() {
  if (WebExtensionPolicy::IsRestrictedURI(FinalURL())) {
    return false;
  }
  if (nsIPrincipal* prin = mLoadInfo->GetLoadingPrincipal()) {
    if (prin->IsSystemPrincipal()) {
      return false;
    }
    const URLInfo* doc = DocumentURL();
    if (doc && WebExtensionPolicy::IsRestrictedURI(*doc)) {
      return false;
    }
  }
  return true;
}

bool WebRequestInfo::Matches(
    const Maybe<Span<const MozContentPolicyType>>& aTypes,
    const MatchPatternSetCore* aUrls, const Maybe<bool>& aIncognito,
    const WebExtensionPolicyCore* aPolicy, bool aIsProxy) {
  if (aTypes &&
      std::find(aTypes->begin(), aTypes->end(), Type()) == aTypes->end()) {
    return false;
  }
  if (aUrls && !aUrls->Matches(FinalURL())) {
    return false;
  }
  bool isPrivate = IsPrivate();
  if (aIncognito && *aIncognito != isPrivate) {
    return false;
  }
  // In theory, we could still be checking CanModify() even without a policy
  // because the check is independent of extensions. However, we do not because
  // there is no way for unprivileged code to end up without one.
  if (!aPolicy) {
    return true;
  }
  // Verify extension access to private requests
  if (isPrivate && !aPolicy->PrivateBrowsingAllowed()) {
    return false;
  }
  // Proxies are allowed access to all urls, including restricted urls.
  if (!aPolicy->CanAccessURI(
          FinalURL(),
          aIsProxy ? dom::WebExtensionPolicy_Binding::ACCESS_IGNORE_RESTRICTIONS
                   : 0)) {
    return false;
  }
  if (aIsProxy) {
    return true;
  }
  // If this isn't the proxy phase of the request, check that the extension
  // has origin permissions for origin that originated the request.
  if (!CanModify()) {
    return false;
  }
  // ACCESS_FILE_ALWAYS is passed instead of gating file access on
  // FileSchemeAllowed(), because we want extensions to have the ability to
  // block http(s) requests from file origins (bug 1621935), without the user
  // being required to grant access to all local files.
  const URLInfo* origin = DocumentURL();
  return !origin ||
         aPolicy->CanAccessURI(
             *origin,
             dom::WebExtensionPolicy_Binding::ACCESS_FILE_ALWAYS |
                 dom::WebExtensionPolicy_Binding::ACCESS_OWN_EXTENSION);
}

uint64_t WebRequestInfo::BrowsingContextId() const {
  uint64_t id = mLoadInfo->GetFrameBrowsingContextID();
  if (!id) {
    id = mLoadInfo->GetAssociatedBrowsingContextID();
  }
  if (!id) {
    id = mLoadInfo->GetBrowsingContextID();
  }
  return id;
}

// The context the request is made from: the associated browsing context
// (for example of a worker), or the loading one.
uint64_t WebRequestInfo::ContextBrowsingContextId() const {
  uint64_t id = mLoadInfo->GetAssociatedBrowsingContextID();
  return id ? id : mLoadInfo->GetBrowsingContextID();
}

// The ancestors of the context, closest first.
const nsTArray<uint64_t>& WebRequestInfo::ContextAncestors() const {
  return mLoadInfo->GetAssociatedBrowsingContextID()
             ? mLoadInfo->AssociatedAncestorBrowsingContextIDs()
             : mLoadInfo->AncestorBrowsingContextIDs();
}

uint64_t WebRequestInfo::TopBrowsingContextId() const {
  const auto& ancestors = ContextAncestors();
  return ancestors.IsEmpty() ? ContextBrowsingContextId()
                             : ancestors.LastElement();
}

int64_t WebRequestInfo::NormalizeFrameId(uint64_t aId) const {
  if (!ContextBrowsingContextId()) {
    return -1;
  }
  if (aId == TopBrowsingContextId()) {
    return 0;
  }
  return int64_t(aId);
}

int64_t WebRequestInfo::FrameId() const {
  return NormalizeFrameId(BrowsingContextId());
}

int64_t WebRequestInfo::ParentFrameId() const {
  if (!ContextBrowsingContextId() ||
      BrowsingContextId() == TopBrowsingContextId()) {
    return -1;
  }
  uint64_t parentId = uint64_t(-1);
  const auto& ancestors = ContextAncestors();
  if (mLoadInfo->GetFrameBrowsingContextID()) {
    parentId = mLoadInfo->GetBrowsingContextID();
  } else if (!ancestors.IsEmpty()) {
    parentId = ancestors[0];
  }
  return NormalizeFrameId(parentId);
}

uint64_t WebRequestInfo::DocumentInnerWindowId() const {
  auto type = mLoadInfo->GetExternalContentPolicyType();
  // Exclude document requests: innerWindowId is used to compute documentId,
  // which reflects the document for which the request is made. When a
  // navigation request is initiated, the target document is unknown. There
  // is not even a guarantee for the received document to be rendering when
  // webRequest.onCompleted is received!
  if (type == ExtContentPolicy::TYPE_DOCUMENT ||
      type == ExtContentPolicy::TYPE_SUBDOCUMENT) {
    return 0;
  }
  // Note: we are intentionally not checking the associated browsing context,
  // because requests from web workers are not made by documents.
  return mLoadInfo->GetInnerWindowID();
}

uint64_t WebRequestInfo::ParentDocumentInnerWindowId() const {
  // For frame loads, the loading document is the parent document.
  if (mLoadInfo->GetFrameBrowsingContextID()) {
    return mLoadInfo->GetInnerWindowID();
  }
  const auto& windows = mLoadInfo->AncestorInnerWindowIDs();
  return windows.IsEmpty() ? 0 : windows[0];
}

Result<Maybe<nsTArray<dom::MozFrameAncestorInfo>>, nsresult>
WebRequestInfo::FrameAncestors() {
  if (!BrowsingContextId()) {
    return Maybe<nsTArray<dom::MozFrameAncestorInfo>>();
  }
  const auto& principals = mLoadInfo->AncestorPrincipals();
  const auto& ids = mLoadInfo->AncestorBrowsingContextIDs();
  MOZ_DIAGNOSTIC_ASSERT(principals.Length() == ids.Length());
  if (principals.Length() != ids.Length()) {
    return Err(NS_ERROR_UNEXPECTED);
  }
  nsTArray<dom::MozFrameAncestorInfo> ancestors;
  // The immediate parent is always the first element in the ancestor arrays,
  // however SUBDOCUMENTs do not have their immediate parent included, so we
  // inject it here. This makes ParentFrameId() == ancestors[0].frameId true
  // for all requests.
  if (mLoadInfo->GetExternalContentPolicyType() ==
      ExtContentPolicy::TYPE_SUBDOCUMENT) {
    auto ancestor = ancestors.AppendElement();
    if (nsCOMPtr<nsIURI> uri = DocumentURI()) {
      (void)uri->GetSpec(ancestor->mUrl);
    }
    ancestor->mFrameId = ParentFrameId();
  }
  for (size_t i = 0; i < principals.Length(); i++) {
    auto ancestor = ancestors.AppendElement();
    MOZ_TRY(principals[i]->GetAsciiSpec(ancestor->mUrl));
    ancestor->mFrameId = NormalizeFrameId(ids[i]);
  }
  return Some(std::move(ancestors));
}

}  // namespace mozilla::extensions
