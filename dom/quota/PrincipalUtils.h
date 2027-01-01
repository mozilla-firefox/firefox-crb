/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_PRINCIPALUTILS_H_
#define DOM_QUOTA_PRINCIPALUTILS_H_

#include <cstdint>

#include "mozilla/dom/quota/PersistenceType.h"
#include "nsStringFwd.h"

class nsIPrincipal;
class nsPIDOMWindowOuter;
enum class nsresult : uint32_t;

namespace mozilla {

template <typename V, typename E>
class Result;

}

namespace mozilla::ipc {

class PrincipalInfo;

}

namespace mozilla::dom::quota {

struct PrincipalMetadata;
class QuotaManager;

bool IsPrincipalInfoValid(const mozilla::ipc::PrincipalInfo& aPrincipalInfo);

Result<PrincipalMetadata, nsresult> GetInfoFromValidatedPrincipalInfo(
    QuotaManager& aQuotaManager,
    const mozilla::ipc::PrincipalInfo& aPrincipalInfo);

nsAutoCString GetGroupFromValidatedPrincipalInfo(
    const mozilla::ipc::PrincipalInfo& aPrincipalInfo);

nsAutoCString GetOriginFromValidatedPrincipalInfo(
    const mozilla::ipc::PrincipalInfo& aPrincipalInfo);

Result<PrincipalMetadata, nsresult> GetInfoFromPrincipal(
    nsIPrincipal* aPrincipal);

Result<PrincipalMetadata, nsresult> GetInfoFromWindow(
    nsPIDOMWindowOuter* aWindow);

Result<nsAutoCString, nsresult> GetOriginFromPrincipal(
    nsIPrincipal* aPrincipal);

Result<nsAutoCString, nsresult> GetOriginFromWindow(
    nsPIDOMWindowOuter* aWindow);

nsLiteralCString GetGroupForChrome();

nsLiteralCString GetOriginForChrome();

PrincipalMetadata GetInfoForChrome();

// Returns the persistence type that storage for the given principal is served
// from: private for private browsing, default otherwise. A quota client with
// a rule of its own, such as IndexedDB for internal origins, applies it first.
//
// The two overloads are not interchangeable, see below.

// This overload only reads the origin attributes, so callers must make sure
// that aPrincipalInfo is a principal that a window or worker actually has.
// Both its regular principal and its storage principal (the partitioned one,
// sent as storagePrincipalInfo by LocalStorage) qualify, because partitioning
// keeps the private browsing attribute.
//
// It must not be a principal created from a storage origin. A private browsing
// origin is stored under a uuid:// storage origin, and the principal created
// for that storage origin has empty origin attributes, so this overload
// returns default for it.
PersistenceType PersistenceTypeForPrincipal(
    const mozilla::ipc::PrincipalInfo& aPrincipalInfo);

// This overload is correct for every principal, because
// GetInfoFromValidatedPrincipalInfo maps a uuid:// storage origin back to the
// private browsing origin and sets mIsPrivate accordingly. Prefer it whenever
// a PrincipalMetadata is available.
//
// When constructing an OriginMetadata from a PrincipalMetadata, derive the
// persistence type from that same PrincipalMetadata so that mPersistenceType
// agrees with mIsPrivate.
PersistenceType PersistenceTypeForPrincipal(
    const PrincipalMetadata& aPrincipalMetadata);

}  // namespace mozilla::dom::quota

#endif  // DOM_QUOTA_PRINCIPALUTILS_H_
