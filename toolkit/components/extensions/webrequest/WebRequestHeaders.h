/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestHeaders_h
#define mozilla_extensions_WebRequestHeaders_h

#include <functional>

#include "js/TypeDecls.h"
#include "mozilla/dom/ChannelWrapperBinding.h"
#include "nsCycleCollectionParticipant.h"
#include "nsString.h"
#include "nsTArray.h"
#include "nsWrapperCache.h"

namespace mozilla::extensions {

class ChannelWrapper;
class WebExtensionPolicy;
class WebExtensionPolicyCore;

// One header of a listener's requestHeaders or responseHeaders result.
struct WebRequestHeaderChange {
  nsString mName;
  // From `value`, or the char codes of `binaryValue`.
  nsString mValue;
  // A binaryValue that is not an array. The JS implementation threw when it
  // reached such an entry, so the changes stop there.
  bool mStop = false;
};

// Like HeaderChanger.validateHeaders in WebRequest.sys.mjs, followed by the
// binaryValue conversion. Returns false if aHeaders is not a valid header
// array, after logging it to the console.
bool ParseHeaderChanges(JSContext* aCx, JS::Handle<JS::Value> aHeaders,
                        nsTArray<WebRequestHeaderChange>& aOut);

// Applies the header changes of the listeners for one event. The changes are
// relative to the headers that were sent to the listeners, not to the result
// of earlier listeners' changes.
class WebRequestHeaderChanges {
 public:
  enum class Kind : uint8_t { Request, Response };
  using SetHeader = std::function<nsresult(
      const nsCString& aName, const nsCString& aValue, bool aMerge)>;

  WebRequestHeaderChanges(Kind aKind, nsTArray<dom::MozHTTPHeader>&& aOriginal)
      : mKind(aKind), mOriginal(std::move(aOriginal)) {}

  Kind GetKind() const { return mKind; }
  const nsTArray<dom::MozHTTPHeader>& Original() const { return mOriginal; }

  // Removes the original headers that are missing from aChanges, sets the new
  // or changed ones, and merges repeated names. Errors are logged to the
  // console. aPolicy may be null for callers without an extension. aURL is the
  // request URL, for the console.
  void Apply(const WebExtensionPolicyCore* aPolicy,
             const nsTArray<WebRequestHeaderChange>& aChanges,
             const nsACString& aURL, const SetHeader& aSetHeader);

 private:
  void SetOne(const WebExtensionPolicyCore* aPolicy, const nsAString& aName,
              const nsAString& aValue, bool aMerge,
              const nsAString& aLowerCaseName, const nsACString& aURL,
              const SetHeader& aSetHeader);

  const Kind mKind;
  const nsTArray<dom::MozHTTPHeader> mOriginal;
  // Response headers: whether a listener changed the CSP.
  bool mDidModifyCSP = false;
};

// The header changer of the JS implementation in WebRequest.sys.mjs, from
// ChannelWrapper.createHeaderChanger().
class WebRequestHeaderChanger final : public nsISupports,
                                      public nsWrapperCache {
 public:
  NS_DECL_CYCLE_COLLECTING_ISUPPORTS
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(WebRequestHeaderChanger)

  WebRequestHeaderChanger(ChannelWrapper* aWrapper,
                          WebRequestHeaderChanges::Kind aKind,
                          nsTArray<dom::MozHTTPHeader>&& aOriginal);

  ChannelWrapper* GetParentObject() const { return mChannelWrapper; }
  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  void GetHeaders(nsTArray<dom::MozHTTPHeader>& aRetVal) const;
  void ApplyChanges(JSContext* aCx, JS::Handle<JS::Value> aHeaders,
                    WebExtensionPolicy* aPolicy);

 private:
  ~WebRequestHeaderChanger() = default;

  RefPtr<ChannelWrapper> mChannelWrapper;
  WebRequestHeaderChanges mChanges;
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestHeaders_h
