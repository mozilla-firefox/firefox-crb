/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_quota_persistencetype_h_
#define mozilla_dom_quota_persistencetype_h_

#include <cstdint>

#include "mozilla/Maybe.h"
#include "mozilla/fallible.h"
#include "nsStringFwd.h"

class nsIFile;

namespace mozilla::dom::quota {

enum PersistenceType {
  PERSISTENCE_TYPE_PERSISTENT = 0,
  // The value 1 was used for the temporary persistence type. The values are
  // stored in storage.sqlite, so it must not be reused.
  PERSISTENCE_TYPE_DEFAULT = 2,
  PERSISTENCE_TYPE_PRIVATE,

  // Stands for an unset persistence type. The values above are not
  // contiguous, so this is not the number of persistence types.
  PERSISTENCE_TYPE_INVALID
};

static const PersistenceType kAllPersistenceTypes[] = {
    PERSISTENCE_TYPE_PERSISTENT, PERSISTENCE_TYPE_DEFAULT,
    PERSISTENCE_TYPE_PRIVATE};

static const PersistenceType kAllPersistenceTypesButPrivate[] = {
    PERSISTENCE_TYPE_PERSISTENT, PERSISTENCE_TYPE_DEFAULT};

static const PersistenceType kBestEffortPersistenceTypes[] = {
    PERSISTENCE_TYPE_DEFAULT, PERSISTENCE_TYPE_PRIVATE};

static const PersistenceType kTemporaryPersistenceTypes[] = {
    PERSISTENCE_TYPE_DEFAULT, PERSISTENCE_TYPE_PRIVATE};

bool IsTemporaryPersistenceType(const PersistenceType aPersistenceType);

bool IsValidPersistenceType(PersistenceType aPersistenceType);

bool IsBestEffortPersistenceType(const PersistenceType aPersistenceType);

nsLiteralCString PersistenceTypeToString(PersistenceType aPersistenceType);

Maybe<PersistenceType> PersistenceTypeFromString(const nsACString& aString,
                                                 const fallible_t&);

PersistenceType PersistenceTypeFromString(const nsACString& aString);

Maybe<PersistenceType> PersistenceTypeFromInt32(int32_t aInt32,
                                                const fallible_t&);

// aFile is expected to be a repository directory (not some file or directory
// within that).
Maybe<PersistenceType> PersistenceTypeFromFile(nsIFile& aFile,
                                               const fallible_t&);

// Returns the other best effort persistence type.
PersistenceType ComplementaryPersistenceType(
    const PersistenceType aPersistenceType);

}  // namespace mozilla::dom::quota

#endif  // mozilla_dom_quota_persistencetype_h_
