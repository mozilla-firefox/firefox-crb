/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestResults_h
#define mozilla_extensions_WebRequestResults_h

#include <functional>

#include "js/TypeDecls.h"
#include "mozilla/extensions/WebRequestInfo.h"
#include "nsString.h"

class nsIHttpChannel;

namespace mozilla::extensions {

class WebExtensionPolicyCore;

// The members of a blocking listener's result that end or reroute the
// request. Header changes are applied with WebRequestHeaderChanges.
struct WebRequestBlockingResult {
  bool mCancel = false;
  // Empty if there is none.
  nsCString mRedirectUrl;
  bool mUpgradeToSecure = false;
};

// Reads a listener's result object, with the truthiness checks of
// WebRequest.sys.mjs. Returns false if reading it threw.
bool ParseBlockingResult(JSContext* aCx, JS::Handle<JS::Value> aResult,
                         WebRequestBlockingResult& aOut);

enum class WebRequestResultOutcome : uint8_t {
  // Nothing that ends the request; later results still apply.
  Continue,
  Canceled,
  Redirected,
};

// Applies a cancel, a redirect or an upgrade to HTTPS (onBeforeRequest
// only). A redirect that fails is logged and treated like none. aOnCanceled
// runs right after the channel is canceled. aPolicy may be null for
// listeners without an extension.
WebRequestResultOutcome ApplyBlockingResult(
    nsIHttpChannel* aChannel, WebRequestEvent aEvent,
    const WebRequestBlockingResult& aResult,
    const WebExtensionPolicyCore* aPolicy, const nsACString& aAddonId,
    const std::function<void()>& aOnCanceled);

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestResults_h
