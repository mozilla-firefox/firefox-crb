/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_STORAGELAYOUT_H_
#define DOM_QUOTA_STORAGELAYOUT_H_

#include <utility>

#include "ErrorList.h"
#include "mozilla/Atomics.h"
#include "mozilla/FunctionRef.h"
#include "mozilla/Maybe.h"
#include "mozilla/Result.h"
#include "mozilla/dom/quota/PersistenceType.h"
#include "nsCOMPtr.h"
#include "nsString.h"

class mozIStorageConnection;
class nsIFile;

namespace mozilla::dom::quota {

struct FullOriginMetadata;
struct OriginMetadata;

// Describes how origin data is laid out under the storage directory.
// QuotaManager resolves origin directories through this interface so that the
// on-disk scheme can be replaced without touching the call sites.
// RepositoryStorageLayout implements the historical
// storage/<persistence type>/<sanitized origin> tree.
class StorageLayout {
 public:
  // The callback is only invoked during the call it is passed to, so it does
  // not need to own what it captures.
  using OriginDirectoryCallback =
      FunctionRef<Result<Ok, nsresult>(nsCOMPtr<nsIFile>&&)>;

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

  // Removes an origin directory obtained from GetOriginDirectory, together
  // with anything the layout keeps for the origin once its last origin
  // directory is gone.
  virtual Result<Ok, nsresult> RemoveOriginDirectory(
      nsIFile& aOriginDirectory) = 0;

  // Called on the IO thread after an origin directory obtained from
  // GetOriginDirectory has been removed without RemoveOriginDirectory, as
  // origin eviction does from the thread that needs the space. Drops anything
  // the layout keeps for the origin once its last origin directory is gone.
  virtual Result<Ok, nsresult> OriginDirectoryRemoved(
      nsIFile& aOriginDirectory) = 0;

  // Moves an origin directory obtained from GetOriginDirectory into
  // aArchiveDirectory, under a name that is unique there, and drops anything
  // the layout keeps for the origin once its last origin directory is gone.
  // Fails with NS_ERROR_FILE_NOT_FOUND when the origin directory doesn't
  // exist.
  virtual Result<Ok, nsresult> ArchiveOriginDirectory(
      nsIFile& aOriginDirectory, nsIFile& aArchiveDirectory) = 0;

  // Creates whatever directory holds the origin directories of
  // aPersistenceType.
  virtual Result<Ok, nsresult> EnsureRepository(
      PersistenceType aPersistenceType) = 0;

  virtual Result<bool, nsresult> DoesRepositoryExist(
      PersistenceType aPersistenceType) = 0;

  // Invokes aCallback for every origin directory of aPersistenceType; a null
  // aCanceled means the walk cannot be interrupted.
  virtual Result<Ok, nsresult> CollectOriginDirectories(
      PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
      const OriginDirectoryCallback& aCallback) = 0;

  // Removes every origin directory of aPersistenceType.
  virtual nsresult RemoveRepository(PersistenceType aPersistenceType) = 0;

  // Identifies the origin an origin directory belongs to without reading
  // its metadata. Fails with NS_ERROR_MALFORMED_URI when the directory cannot
  // be attributed to an origin.
  virtual Result<OriginMetadata, nsresult> GetOriginMetadata(
      nsIFile& aOriginDirectory) = 0;

  // Loads the full metadata of an origin directory, rebuilding it when the
  // stored copy is unusable. The bool reports whether a rebuild happened.
  virtual Result<std::pair<FullOriginMetadata, bool>, nsresult>
  LoadFullOriginMetadataWithRestoreAndStatus(nsIFile& aOriginDirectory) = 0;

  // Records aFullOriginMetadata next to the origin data. The origin table of
  // storage.sqlite is updated by the caller.
  virtual nsresult PersistOriginMetadata(
      nsIFile& aOriginDirectory,
      const FullOriginMetadata& aFullOriginMetadata) = 0;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_STORAGELAYOUT_H_
