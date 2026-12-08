/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_ClipboardTransferableValidator_h
#define mozilla_dom_ClipboardTransferableValidator_h

#include "mozilla/dom/ContentParent.h"
#include "mozilla/dom/IPCTransferable.h"
#include "mozilla/net/CookieJarSettingsValidator.h"
#include "nsIPrincipal.h"

namespace mozilla::dom {

// Validates an IPCTransferable which the content process of |aHandle| wants to
// write to the clipboard.
class MOZ_STACK_CLASS ClipboardTransferableValidator final
    : public IPCTransferableValidator {
 public:
  explicit ClipboardTransferableValidator(
      ThreadsafeContentParentHandle* aHandle)
      : mHandle(aHandle) {}

  bool ValidateDataPrincipal(nsIPrincipal* aPrincipal) override {
    return mHandle->ValidatePrincipal(aPrincipal,
                                      {ValidatePrincipalOptions::AllowNullPtr});
  }

  net::CookieJarSettingsArgsValidator& ValidatorForCookieJarSettings()
      override {
    return mCookieJarSettingsValidator;
  }

 private:
  ThreadsafeContentParentHandle* mHandle;
  net::ContentCookieJarSettingsArgsValidator mCookieJarSettingsValidator;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_ClipboardTransferableValidator_h
