/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/StorageBucket.h"

#include "StorageBucketRequest.h"
#include "js/Value.h"
#include "mozilla/ErrorResult.h"
#include "mozilla/Maybe.h"
#include "mozilla/dom/StorageBucketManagerBinding.h"
#include "mozilla/dom/StorageManagerBinding.h"
#include "mozilla/dom/quota/PQuotaChild.h"
#include "mozilla/ipc/PBackgroundSharedTypes.h"
#include "nsIGlobalObject.h"
#include "nsIPrincipal.h"

namespace mozilla::dom {

using namespace mozilla::dom::quota;
using mozilla::ipc::PrincipalInfo;

namespace {

StorageBucketMetadata GetMetadata(
    const StorageBucketMetadataResponse& aResponse) {
  return aResponse.get_StorageBucketMetadata();
}

}  // namespace

StorageBucket::StorageBucket(nsIGlobalObject* aGlobal, const nsACString& aName,
                             int64_t aId)
    : mGlobal(aGlobal), mName(NS_ConvertUTF8toUTF16(aName)), mId(aId) {
  MOZ_ASSERT(aGlobal);
}

StorageBucket::~StorageBucket() = default;

NS_INTERFACE_MAP_BEGIN_CYCLE_COLLECTION(StorageBucket)
  NS_WRAPPERCACHE_INTERFACE_MAP_ENTRY
  NS_INTERFACE_MAP_ENTRY(nsISupports)
NS_INTERFACE_MAP_END

NS_IMPL_CYCLE_COLLECTING_ADDREF(StorageBucket)
NS_IMPL_CYCLE_COLLECTING_RELEASE(StorageBucket)
NS_IMPL_CYCLE_COLLECTION_WRAPPERCACHE(StorageBucket, mGlobal)

JSObject* StorageBucket::WrapObject(JSContext* aCx,
                                    JS::Handle<JSObject*> aGivenProto) {
  return StorageBucket_Binding::Wrap(aCx, this, aGivenProto);
}

already_AddRefed<Promise> StorageBucket::Persist(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [id = mId](PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
                 nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendUpdateStorageBucket(
                aPrincipalInfo, id, HasPersistentStoragePermission(aPrincipal),
                Nothing()),
            GetMetadata,
            [](Promise* aPromise, const StorageBucketMetadata& aMetadata) {
              aPromise->MaybeResolve(aMetadata.persisted());
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucket::Persisted(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [id = mId](PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
                 nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendGetStorageBucket(aPrincipalInfo, id), GetMetadata,
            [](Promise* aPromise, const StorageBucketMetadata& aMetadata) {
              aPromise->MaybeResolve(aMetadata.persisted());
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucket::Estimate(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [id = mId](PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
                 nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendEstimateStorageBucket(aPrincipalInfo, id),
            [](const StorageBucketEstimateResponse& aResponse) {
              return aResponse.get_StorageBucketEstimate();
            },
            [](Promise* aPromise, const StorageBucketEstimate& aEstimate) {
              StorageEstimate estimate;
              estimate.mUsage.Construct() = aEstimate.usage();
              estimate.mQuota.Construct() = aEstimate.quota();

              aPromise->MaybeResolve(estimate);
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucket::SetExpires(double aExpires,
                                                    ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [id = mId, aExpires](PQuotaChild& aActor,
                           const PrincipalInfo& aPrincipalInfo,
                           nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendUpdateStorageBucket(aPrincipalInfo, id,
                                           /* aPersist */ false,
                                           Some(aExpires)),
            GetMetadata,
            [](Promise* aPromise, const StorageBucketMetadata& aMetadata) {
              aPromise->MaybeResolveWithUndefined();
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

already_AddRefed<Promise> StorageBucket::Expires(ErrorResult& aRv) {
  RefPtr<Promise> promise = Promise::Create(mGlobal, aRv);
  if (NS_WARN_IF(aRv.Failed())) {
    return nullptr;
  }

  RunStorageBucketRequest(
      mGlobal, promise,
      [id = mId](PQuotaChild& aActor, const PrincipalInfo& aPrincipalInfo,
                 nsIPrincipal* aPrincipal) {
        return CompleteStorageBucketRequest(
            aActor.SendGetStorageBucket(aPrincipalInfo, id), GetMetadata,
            [](Promise* aPromise, const StorageBucketMetadata& aMetadata) {
              if (aMetadata.expires().isSome()) {
                aPromise->MaybeResolve(*aMetadata.expires());
              } else {
                aPromise->MaybeResolve(JS::NullHandleValue);
              }
            },
            RejectWithUnknownError());
      });

  return promise.forget();
}

}  // namespace mozilla::dom
