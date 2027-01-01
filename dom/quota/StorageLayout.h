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
#include "mozilla/EnumSet.h"
#include "mozilla/FunctionRef.h"
#include "mozilla/Result.h"
#include "mozilla/dom/quota/PersistenceType.h"
#include "nsCOMPtr.h"
#include "nsString.h"

class mozIStorageConnection;
class nsIFile;

namespace mozilla::dom::quota {

struct OriginMetadata;

using PersistenceTypes = EnumSet<PersistenceType>;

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
  // The callback is only invoked during the call it is passed to, so it does
  // not need to own what it captures.
  using OriginDataDirectoryCallback =
      FunctionRef<Result<Ok, nsresult>(nsCOMPtr<nsIFile>&&)>;

  // Receives an origin data directory and the persistence type it serves.
  using InitQuotaCallback =
      FunctionRef<Result<Ok, nsresult>(nsCOMPtr<nsIFile>&&, PersistenceType)>;

  enum class Type { Repository, Bucket };

  virtual ~StorageLayout() = default;

  // Tells which implementation this is, for code which needs more than this
  // interface offers.
  virtual Type GetType() const = 0;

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

  // Moves an origin data directory obtained from GetOriginDataDirectory into
  // aArchiveDirectory, under a name that is unique there, and drops anything
  // the layout keeps for the origin once its last origin data directory is
  // gone. Fails with NS_ERROR_FILE_NOT_FOUND when the origin data directory
  // doesn't exist.
  virtual Result<Ok, nsresult> ArchiveOriginDataDirectory(
      nsIFile& aOriginDataDirectory, nsIFile& aArchiveDirectory) = 0;

  // Called on the IO thread when quota is loaded from disk. Creates whatever
  // directories the layout needs to hold the origins of the persistence types
  // in aScope and presents every origin data directory of those types to
  // aCallback. The layout walks its tree in the order that suits it, so the
  // directories of different persistence types can be presented in any order.
  virtual Result<Ok, nsresult> InitQuota(
      PersistenceTypes aScope, const InitQuotaCallback& aCallback) = 0;

  // Called during InitQuota for a directory it presented, with the metadata
  // QuotaManager loaded for the directory. Returns false when the directory
  // cannot be used as it is. The layout then repairs it and presents it again
  // before InitQuota returns.
  virtual Result<bool, nsresult> AcceptOriginDataDirectory(
      nsIFile& aOriginDataDirectory, const OriginMetadata& aOriginMetadata) = 0;

  // False when there cannot be any origin data directory of aPersistenceType.
  virtual Result<bool, nsresult> MayHaveOriginDataDirectories(
      PersistenceType aPersistenceType) = 0;

  // Invokes aCallback for every origin data directory of aPersistenceType; a
  // null aCanceled means the walk cannot be interrupted.
  virtual Result<Ok, nsresult> CollectOriginDataDirectories(
      PersistenceType aPersistenceType, const Atomic<bool>* aCanceled,
      const OriginDataDirectoryCallback& aCallback) = 0;

  // Removes the origin data directories of every private browsing origin.
  virtual nsresult RemovePrivateOriginDataDirectories() = 0;

  // Identifies the origin an origin data directory belongs to without reading
  // its metadata. Fails with NS_ERROR_MALFORMED_URI when the directory names
  // an origin that storage cannot be used for, which callers skip. Any other
  // error, such as a name that doesn't parse as an origin, is a failure.
  virtual Result<OriginMetadata, nsresult> GetOriginMetadata(
      nsIFile& aOriginDataDirectory) = 0;

  // The persistence type an origin data directory serves, derived from where
  // the directory is.
  virtual Result<PersistenceType, nsresult> GetPersistenceType(
      nsIFile& aOriginDataDirectory) = 0;

  // The directory that holds the metadata file of an origin data directory.
  // The origin data directories of an origin can share one.
  virtual Result<nsCOMPtr<nsIFile>, nsresult> GetMetadataDirectory(
      nsIFile& aOriginDataDirectory) = 0;

  // Writes the metadata of an origin data directory anew, from what the layout
  // knows about the directory, after QuotaManager found the stored copy
  // unusable.
  virtual nsresult RestoreOriginMetadata(nsIFile& aOriginDataDirectory) = 0;
};

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_STORAGELAYOUT_H_
