/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/extensions/WebRequestHeaders.h"

#include "js/Array.h"
#include "js/Conversions.h"
#include "js/PropertyAndElement.h"
#include "jsapi.h"
#include "mozilla/extensions/ChannelWrapper.h"
#include "mozilla/extensions/MatchPattern.h"
#include "mozilla/extensions/WebExtensionPolicy.h"
#include "nsContentUtils.h"
#include "nsNetUtil.h"
#include "nsUnicharUtils.h"

namespace mozilla::extensions {

static void LogError(const nsAString& aMessage) {
  nsContentUtils::LogSimpleConsoleError(aMessage, "extension"_ns, false, true);
}

static void LogError(const nsACString& aMessage) {
  LogError(NS_ConvertUTF8toUTF16(aMessage));
}

static bool IsArray(JSContext* aCx, JS::Handle<JS::Value> aValue) {
  bool isArray = false;
  if (!JS::IsArrayObject(aCx, aValue, &isArray)) {
    JS_ClearPendingException(aCx);
    return false;
  }
  return isArray;
}

static bool GetString(JSContext* aCx, JS::Handle<JSObject*> aObj,
                      const char* aName, bool* aIsString, nsAString& aOut) {
  JS::Rooted<JS::Value> value(aCx);
  if (!JS_GetProperty(aCx, aObj, aName, &value)) {
    return false;
  }
  *aIsString = value.isString();
  return !*aIsString || AssignJSString(aCx, aOut, value.toString());
}

// String.fromCharCode(...aArray).
static bool FromCharCodes(JSContext* aCx, JS::Handle<JSObject*> aArray,
                          nsAString& aOut) {
  uint32_t length = 0;
  if (!JS::GetArrayLength(aCx, aArray, &length)) {
    return false;
  }
  aOut.Truncate();
  JS::Rooted<JS::Value> element(aCx);
  for (uint32_t i = 0; i < length; i++) {
    uint16_t code = 0;
    if (!JS_GetElement(aCx, aArray, i, &element) ||
        !JS::ToUint16(aCx, element, &code)) {
      return false;
    }
    aOut.Append(char16_t(code));
  }
  return true;
}

bool ParseHeaderChanges(JSContext* aCx, JS::Handle<JS::Value> aHeaders,
                        nsTArray<WebRequestHeaderChange>& aOut) {
  auto invalid = [&]() {
    JS_ClearPendingException(aCx);
    nsAutoString source;
    if (JSString* str = JS_ValueToSource(aCx, aHeaders)) {
      (void)AssignJSString(aCx, source, str);
    }
    JS_ClearPendingException(aCx);
    LogError(u"Invalid header array: "_ns + source);
    return false;
  };

  if (!IsArray(aCx, aHeaders)) {
    return invalid();
  }
  JS::Rooted<JSObject*> array(aCx, &aHeaders.toObject());
  uint32_t length = 0;
  if (!JS::GetArrayLength(aCx, array, &length)) {
    return invalid();
  }

  // Like validateHeaders: every entry is an object with a string name, and a
  // string value or an array binaryValue.
  JS::Rooted<JS::Value> element(aCx);
  JS::Rooted<JSObject*> obj(aCx);
  JS::Rooted<JS::Value> binaryValue(aCx);
  nsAutoString ignored;
  for (uint32_t i = 0; i < length; i++) {
    if (!JS_GetElement(aCx, array, i, &element)) {
      return invalid();
    }
    if (!element.isObject() || JS::IsCallable(&element.toObject())) {
      return invalid();
    }
    obj = &element.toObject();
    bool nameIsString = false;
    bool valueIsString = false;
    if (!GetString(aCx, obj, "name", &nameIsString, ignored) || !nameIsString ||
        !GetString(aCx, obj, "value", &valueIsString, ignored) ||
        !JS_GetProperty(aCx, obj, "binaryValue", &binaryValue)) {
      return invalid();
    }
    if (!valueIsString && !IsArray(aCx, binaryValue)) {
      return invalid();
    }
  }

  for (uint32_t i = 0; i < length; i++) {
    WebRequestHeaderChange* change = aOut.AppendElement();
    bool isString = false;
    if (!JS_GetElement(aCx, array, i, &element)) {
      return invalid();
    }
    obj = &element.toObject();
    if (!GetString(aCx, obj, "name", &isString, change->mName) ||
        !GetString(aCx, obj, "value", &isString, change->mValue) ||
        !JS_GetProperty(aCx, obj, "binaryValue", &binaryValue)) {
      return invalid();
    }
    if (JS::ToBoolean(binaryValue)) {
      if (!IsArray(aCx, binaryValue)) {
        change->mStop = true;
        continue;
      }
      JS::Rooted<JSObject*> codes(aCx, &binaryValue.toObject());
      if (!FromCharCodes(aCx, codes, change->mValue)) {
        return invalid();
      }
    }
  }
  return true;
}

static nsString LowerCase(const nsAString& aName) {
  nsString lower(aName);
  ToLowerCase(lower);
  return lower;
}

// Like the conversion of a JS string to a WebIDL ByteString.
static bool ToByteString(const nsAString& aIn, nsACString& aOut,
                         nsACString& aError) {
  for (size_t i = 0; i < aIn.Length(); i++) {
    if (aIn[i] > 0xFF) {
      aError = nsPrintfCString(
          "TypeError: Cannot convert string to ByteString because the "
          "character at index %zu has value %u which is greater than 255.",
          i, unsigned(aIn[i]));
      return false;
    }
  }
  LossyCopyUTF16toASCII(aIn, aOut);
  return true;
}

static nsCString ErrorName(nsresult aRv) {
  nsAutoCString name;
  GetErrorName(aRv, name);
  return std::move(name);
}

// JSON.stringify(aName).
static nsCString QuoteName(const nsAString& aName) {
  nsAutoString quoted(u"\""_ns);
  for (size_t i = 0; i < aName.Length(); i++) {
    char16_t c = aName[i];
    if (c == '"' || c == '\\') {
      quoted.Append('\\');
      quoted.Append(c);
    } else if (c < 0x20) {
      quoted.AppendPrintf("\\u%04x", unsigned(c));
    } else {
      quoted.Append(c);
    }
  }
  quoted.Append('"');
  return NS_ConvertUTF16toUTF8(quoted);
}

// Like policy.debugName, set in ExtensionProcessScript.sys.mjs.
static nsCString DebugName(const WebExtensionPolicyCore& aPolicy) {
  nsAutoCString id;
  aPolicy.Id()->ToUTF8String(id);
  nsAutoCString url;
  if (nsIURI* base = aPolicy.BaseURI()) {
    (void)base->GetSpec(url);
  }
  return nsPrintfCString("%s (ID: %s, %s)", QuoteName(aPolicy.Name()).get(),
                         id.get(), url.get());
}

// Like checkRestrictedHeaderValue in WebRequest.sys.mjs. Returns the error,
// or an empty string.
static nsCString HostHeaderError(const WebExtensionPolicyCore* aPolicy,
                                 const nsAString& aValue) {
  nsCOMPtr<nsIURI> uri;
  nsresult rv =
      NS_NewURI(getter_AddRefs(uri), u"https://"_ns + aValue + u"/"_ns);
  if (NS_FAILED(rv)) {
    return ErrorName(rv);
  }
  URLInfo url(uri);
  if (aPolicy && !aPolicy->HostPermissionsMatch(url)) {
    return "Error: Unable to set host header, url missing from permissions."_ns;
  }
  if (WebExtensionPolicy::IsRestrictedURI(url)) {
    return "Error: Unable to set host header to restricted url."_ns;
  }
  if (aPolicy && aPolicy->CheckGuarded(url).isSome()) {
    return "Error: Unable to set host header to guarded url."_ns;
  }
  return ""_ns;
}

static bool IsMV3RestrictedResponseHeader(const nsAString& aLowerCaseName) {
  return aLowerCaseName.EqualsLiteral("cross-origin-embedder-policy") ||
         aLowerCaseName.EqualsLiteral("cross-origin-opener-policy") ||
         aLowerCaseName.EqualsLiteral("cross-origin-resource-policy") ||
         aLowerCaseName.EqualsLiteral("x-frame-options") ||
         StringBeginsWith(aLowerCaseName, u"access-control-"_ns);
}

void WebRequestHeaderChanges::SetOne(const WebExtensionPolicyCore* aPolicy,
                                     const nsAString& aName,
                                     const nsAString& aValue, bool aMerge,
                                     const nsAString& aLowerCaseName,
                                     const nsACString& aURL,
                                     const SetHeader& aSetHeader) {
  bool request = mKind == Kind::Request;
  NS_ConvertUTF16toUTF8 name(aName);
  auto fail = [&](const nsACString& aError) {
    LogError(nsPrintfCString("Error setting %s header %s: %s",
                             request ? "request" : "response", name.get(),
                             PromiseFlatCString(aError).get()));
  };

  if (request) {
    if (!aValue.IsEmpty() && aLowerCaseName.EqualsLiteral("host")) {
      nsCString error = HostHeaderError(aPolicy, aValue);
      if (!error.IsEmpty()) {
        fail(error);
        return;
      }
    }
  } else {
    bool mv3 = aPolicy && aPolicy->ManifestVersion() > 2;
    if (aLowerCaseName.EqualsLiteral("content-security-policy")) {
      // When multiple add-ons change the CSP, enforce the combined (strictest)
      // policy - see bug 1462989 for motivation.
      // When value is unset, don't force the header to be merged, to allow
      // add-ons to clear the header if wanted.
      if (!aValue.IsEmpty()) {
        aMerge = aMerge || mDidModifyCSP;
      }
      // For manifest_version 3 extensions, we are currently only allowing to
      // merge additional CSP strings to the existing ones. An empty value
      // (which would clear the header) is a no-op.
      if (mv3) {
        if (aValue.IsEmpty()) {
          return;
        }
        aMerge = true;
      }
      mDidModifyCSP = true;
    } else if (mv3 && IsMV3RestrictedResponseHeader(aLowerCaseName)) {
      // TODO (Bug 1787155 and Bug 1273281) open this up to MV3 extensions,
      // locked behind manifest.json declarative permission and a separate
      // explicit user-controlled permission (and ideally also check for
      // changes that would lead to security downgrades).
      LogError(nsPrintfCString(
          "Disallowed change restricted response header %s on %s from %s",
          name.get(), PromiseFlatCString(aURL).get(),
          DebugName(*aPolicy).get()));
      return;
    }
  }

  nsAutoCString byteName;
  nsAutoCString byteValue;
  nsAutoCString error;
  if (!ToByteString(aName, byteName, error) ||
      !ToByteString(aValue, byteValue, error)) {
    fail(error);
    return;
  }
  nsresult rv = aSetHeader(byteName, byteValue, aMerge);
  if (NS_FAILED(rv)) {
    fail(ErrorName(rv));
  }
}

void WebRequestHeaderChanges::Apply(
    const WebExtensionPolicyCore* aPolicy,
    const nsTArray<WebRequestHeaderChange>& aChanges, const nsACString& aURL,
    const SetHeader& aSetHeader) {
  // Like HeaderChanger.getMap(): the last header of a name wins, in the order
  // in which the names first appear.
  nsTArray<std::pair<nsString, nsString>> original;
  for (const auto& header : mOriginal) {
    nsString lower = LowerCase(NS_ConvertASCIItoUTF16(header.mName));
    NS_ConvertASCIItoUTF16 value(header.mValue);
    bool found = false;
    for (auto& [name, existing] : original) {
      if (name == lower) {
        existing = value;
        found = true;
        break;
      }
    }
    if (!found) {
      original.AppendElement(std::make_pair(lower, nsString(value)));
    }
  }
  auto findOriginal = [&](const nsAString& aLower) -> const nsString* {
    for (const auto& [name, value] : original) {
      if (name == aLower) {
        return &value;
      }
    }
    return nullptr;
  };

  nsTArray<nsString> newNames;
  for (const auto& change : aChanges) {
    newNames.AppendElement(LowerCase(change.mName));
  }

  // Remove missing headers.
  for (const auto& [name, value] : original) {
    if (!newNames.Contains(name)) {
      SetOne(aPolicy, name, u""_ns, false, name, aURL, aSetHeader);
    }
  }

  // Set new or changed headers. If there are multiple headers with the same
  // name (e.g. Set-Cookie), merge them, instead of having new values
  // overwrite previous ones.
  //
  // When the new value of a header is equal the existing value of the header
  // (e.g. the initial response set "Set-Cookie: examplename=examplevalue",
  // and an extension also added the header
  // "Set-Cookie: examplename=examplevalue") then the header value is not
  // re-set, but subsequent headers of the same type will be merged in.
  nsTArray<nsString> alreadySet;
  for (size_t i = 0; i < aChanges.Length(); i++) {
    const WebRequestHeaderChange& change = aChanges[i];
    if (change.mStop) {
      LogError(u"TypeError: binaryValue is not an array"_ns);
      return;
    }
    const nsString& lower = newNames[i];
    const nsString* originalValue = findOriginal(lower);
    if (!originalValue || change.mValue != *originalValue) {
      SetOne(aPolicy, change.mName, change.mValue, alreadySet.Contains(lower),
             lower, aURL, aSetHeader);
    }
    if (!alreadySet.Contains(lower)) {
      alreadySet.AppendElement(lower);
    }
  }
}

NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(WebRequestHeaderChanger, mChannelWrapper)
NS_IMPL_CYCLE_COLLECTING_ADDREF(WebRequestHeaderChanger)
NS_IMPL_CYCLE_COLLECTING_RELEASE(WebRequestHeaderChanger)
NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(WebRequestHeaderChanger)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

WebRequestHeaderChanger::WebRequestHeaderChanger(
    ChannelWrapper* aWrapper, WebRequestHeaderChanges::Kind aKind,
    nsTArray<dom::MozHTTPHeader>&& aOriginal)
    : mChannelWrapper(aWrapper), mChanges(aKind, std::move(aOriginal)) {}

JSObject* WebRequestHeaderChanger::WrapObject(
    JSContext* aCx, JS::Handle<JSObject*> aGivenProto) {
  return dom::MozWebRequestHeaderChanger_Binding::Wrap(aCx, this, aGivenProto);
}

void WebRequestHeaderChanger::GetHeaders(
    nsTArray<dom::MozHTTPHeader>& aRetVal) const {
  aRetVal = mChanges.Original().Clone();
}

void WebRequestHeaderChanger::ApplyChanges(JSContext* aCx,
                                           JS::Handle<JS::Value> aHeaders,
                                           WebExtensionPolicy* aPolicy) {
  nsTArray<WebRequestHeaderChange> changes;
  if (!ParseHeaderChanges(aCx, aHeaders, changes)) {
    return;
  }
  nsAutoString url;
  mChannelWrapper->GetFinalURL(url);
  RefPtr<ChannelWrapper> wrapper = mChannelWrapper;
  bool request = mChanges.GetKind() == WebRequestHeaderChanges::Kind::Request;
  mChanges.Apply(
      aPolicy ? aPolicy->Core() : nullptr, changes, NS_ConvertUTF16toUTF8(url),
      [&](const nsCString& aName, const nsCString& aValue, bool aMerge) {
        ErrorResult rv;
        if (request) {
          wrapper->SetRequestHeader(aName, aValue, aMerge, rv);
        } else {
          wrapper->SetResponseHeader(aName, aValue, aMerge, rv);
        }
        return rv.StealNSResult();
      });
}

}  // namespace mozilla::extensions
