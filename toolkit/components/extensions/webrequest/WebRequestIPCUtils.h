/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestIPCUtils_h
#define mozilla_extensions_WebRequestIPCUtils_h

#include "ipc/IPCMessageUtilsSpecializations.h"
#include "mozilla/dom/BindingIPCUtils.h"
#include "mozilla/dom/ChannelWrapperBinding.h"

// Sends the webRequest event details, which are built in C++ as a WebIDL
// dictionary, to the WebExtension process as they are.
namespace IPC {

template <>
struct ParamTraits<mozilla::dom::MozContentPolicyType>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::MozContentPolicyType> {};

template <>
struct ParamTraits<mozilla::dom::MozUrlClassificationFlags>
    : public mozilla::dom::WebIDLEnumSerializer<
          mozilla::dom::MozUrlClassificationFlags> {};

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::MozHTTPHeader, mName, mValue);

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::MozFrameAncestorInfo, mUrl,
                                  mFrameId);

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::MozUrlClassification,
                                  mFirstParty, mThirdParty);

DEFINE_IPC_SERIALIZER_WITH_FIELDS(mozilla::dom::MozProxyInfo, mHost, mPort,
                                  mType, mProxyDNS, mUsername, mFailoverTimeout,
                                  mProxyAuthorizationHeader,
                                  mConnectionIsolationKey);

DEFINE_IPC_SERIALIZER_WITH_FIELDS(
    mozilla::dom::MozWebRequestEventDetails, mRequestId, mUrl, mOriginUrl,
    mDocumentUrl, mMethod, mType, mTimeStamp, mTabId, mFrameId, mParentFrameId,
    mIncognito, mThirdParty, mCookieStoreId, mUrgentSend, mFromCache,
    mStatusCode, mStatusLine, mError, mProxyInfo, mIp, mFrameAncestors,
    mUrlClassification, mRequestSize, mResponseSize, mDocumentId,
    mParentDocumentId, mRequestHeaders, mResponseHeaders);

}  // namespace IPC

#endif  // mozilla_extensions_WebRequestIPCUtils_h
