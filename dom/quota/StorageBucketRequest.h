/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef DOM_QUOTA_STORAGEBUCKETREQUEST_H_
#define DOM_QUOTA_STORAGEBUCKETREQUEST_H_

#include <functional>
#include <utility>

#include "mozilla/MozPromise.h"
#include "mozilla/RefPtr.h"
#include "mozilla/dom/Promise.h"
#include "nsThreadUtils.h"

class nsIGlobalObject;
class nsIPrincipal;

namespace mozilla {

namespace ipc {
class PrincipalInfo;
}

namespace dom {

namespace quota {
class PQuotaChild;
}

// Settles the DOM promise of a request. It is created on the main thread and
// runs on the thread the promise belongs to, so it must not capture anything
// which is bound to the main thread.
using StorageBucketCompletion = std::function<void(Promise*)>;

using StorageBucketCompletionPromise =
    MozPromise<StorageBucketCompletion, nsresult, true>;

// Sends a request to the parent process. Always called on the main thread.
using StorageBucketRequest =
    std::function<RefPtr<StorageBucketCompletionPromise>(
        quota::PQuotaChild&, const mozilla::ipc::PrincipalInfo&,
        nsIPrincipal*)>;

// Runs aRequest for the storage key of aGlobal and settles aPromise with the
// completion it produces. Can be called on the main thread and on worker
// threads.
void RunStorageBucketRequest(nsIGlobalObject* aGlobal, Promise* aPromise,
                             StorageBucketRequest&& aRequest);

// Whether the "persistent-storage" permission is currently granted. Main
// thread only.
bool HasPersistentStoragePermission(nsIPrincipal* aPrincipal);

// The completion used for a bucket which has been removed, and for internal
// errors.
StorageBucketCompletion RejectWithUnknownError();

// Turns the response of a PQuota request into a completion: aOnValue settles
// the promise with what aGetter extracts from a successful response, aOnError
// is used for a failed one.
template <typename PromiseT, typename Getter, typename OnValue>
RefPtr<StorageBucketCompletionPromise> CompleteStorageBucketRequest(
    RefPtr<PromiseT> aResponsePromise, Getter aGetter, OnValue aOnValue,
    StorageBucketCompletion aOnError) {
  return aResponsePromise->Then(
      GetMainThreadSerialEventTarget(), __func__,
      [getter = std::move(aGetter), onValue = std::move(aOnValue),
       onError = std::move(aOnError)](
          typename PromiseT::ResolveOrRejectValue&& aValue) mutable {
        using ResponseT = typename PromiseT::ResolveValueType;

        if (aValue.IsReject() ||
            aValue.ResolveValue().type() == ResponseT::Tnsresult) {
          return StorageBucketCompletionPromise::CreateAndResolve(
              std::move(onError), __func__);
        }

        return StorageBucketCompletionPromise::CreateAndResolve(
            StorageBucketCompletion(
                [value = getter(aValue.ResolveValue()),
                 onValue = std::move(onValue)](Promise* aPromise) {
                  onValue(aPromise, value);
                }),
            __func__);
      });
}

}  // namespace dom
}  // namespace mozilla

#endif  // DOM_QUOTA_STORAGEBUCKETREQUEST_H_
