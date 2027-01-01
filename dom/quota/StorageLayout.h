/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_STORAGELAYOUT_H_
#define DOM_QUOTA_STORAGELAYOUT_H_

#include <utility>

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
// QuotaManager resolves and enumerates origin data directories through this
// interface and assumes nothing about the tree they are in, so that the
// on-disk scheme can be replaced without touching the call sites. A
// persistence type says how the data of a request is treated; where that puts
// the data is up to the layout.
// RepositoryStorageLayout implements the historical
// storage/<persistence type>/<sanitized origin> tree.
class StorageLayout {
 public:
  virtual ~StorageLayout() = default;

  // Identifies the layout in storage.sqlite, so that data cached there for
  // one layout is not trusted by another.
  virtual nsLiteralCString Name() const = 0;

  // Called on the IO thread right after storage.sqlite has been opened.
  virtual nsresult Init(mozIStorageConnection& aConnection) = 0;

  // Called on the IO thread when storage is shut down.
  virtual void Shutdown() = 0;

  // Called on the IO thread after the whole storage directory and
  // storage.sqlite have been removed, so that nothing which was learned from
  // them survives.
  virtual void StorageRemoved() = 0;

  // Must be callable from any thread.
  virtual Result<nsCOMPtr<nsIFile>, nsresult> GetOriginDataDirectory(
      const OriginMetadata& aOriginMetadata) const = 0;

  // The sanitized origin string the layout uses as the origin data directory
  // name, Nothing when directory names carry no origin information.
  virtual Maybe<nsString> GetSanitizedOriginDataDirectoryName(
      const OriginMetadata& aOriginMetadata) const = 0;

  // Called on the IO thread when a single origin is initialized. Resolves the
  // origin data directory as GetOriginDataDirectory does and, when
  // aCreateIfNonExistent is set, creates it along with whatever bookkeeping the
  // layout needs for it. The bool reports whether the directory was newly
  // created.
  virtual Result<std::pair<nsCOMPtr<nsIFile>, bool>, nsresult> InitOrigin(
      const OriginMetadata& aOriginMetadata, bool aCreateIfNonExistent) = 0;

  // Removes an origin data directory obtained from GetOriginDataDirectory,
  // together with anything the layout keeps for the origin once its last origin
  // data directory is gone.
  virtual Result<Ok, nsresult> RemoveOriginDataDirectory(
      nsIFile& aOriginDataDirectory) = 0;

  // Called on the IO thread after an origin data directory obtained from
  // GetOriginDataDirectory has been removed without RemoveOriginDataDirectory,
  // as origin eviction does from the thread that needs the space. Drops
  // anything the layout keeps for the origin once its last origin data
  // directory is gone.
  virtual Result<Ok, nsresult> OriginDataDirectoryRemoved(
      nsIFile& aOriginDataDirectory) = 0;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_STORAGELAYOUT_H_
