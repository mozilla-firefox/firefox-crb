/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_STORAGELAYOUT_H_
#define DOM_QUOTA_STORAGELAYOUT_H_

#include "ErrorList.h"
#include "mozilla/Maybe.h"
#include "mozilla/Result.h"
#include "nsCOMPtr.h"
#include "nsString.h"

class mozIStorageConnection;
class nsIFile;

namespace mozilla::dom::quota {

struct OriginMetadata;

// Describes how origin data is laid out under the storage directory.
// QuotaManager resolves origin directories through this interface so that the
// on-disk scheme can be replaced without touching the call sites.
// RepositoryStorageLayout implements the historical
// storage/<persistence type>/<sanitized origin> tree.
class StorageLayout {
 public:
  virtual ~StorageLayout() = default;

  // Called on the IO thread right after storage.sqlite has been opened.
  virtual nsresult Init(mozIStorageConnection& aConnection) = 0;

  // Called on the IO thread when storage is shut down.
  virtual void Shutdown() = 0;

  // Must be callable from any thread.
  virtual Result<nsCOMPtr<nsIFile>, nsresult> GetOriginDirectory(
      const OriginMetadata& aOriginMetadata) const = 0;

  // The sanitized origin string the layout uses as the origin directory name,
  // Nothing when directory names carry no origin information.
  virtual Maybe<nsString> GetSanitizedOriginDirectoryName(
      const OriginMetadata& aOriginMetadata) const = 0;

  // Creates aOriginDirectory (previously obtained from GetOriginDirectory) and
  // whatever bookkeeping the layout needs for it. Returns true when the
  // directory was newly created.
  virtual Result<bool, nsresult> EnsureOriginDirectory(
      const OriginMetadata& aOriginMetadata, nsIFile& aOriginDirectory) = 0;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_STORAGELAYOUT_H_
