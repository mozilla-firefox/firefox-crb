/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_StorageBucket_h
#define mozilla_dom_StorageBucket_h

#include <cstdint>

#include "nsCOMPtr.h"
#include "nsCycleCollectionParticipant.h"
#include "nsISupports.h"
#include "nsString.h"
#include "nsWrapperCache.h"

class nsIGlobalObject;

namespace mozilla {

class ErrorResult;

namespace dom {

class Promise;

// A bucket opened through navigator.storageBuckets. The object refers to the
// bucket by its id, so once that bucket has been deleted its methods fail,
// even when a new bucket with the same name exists.
class StorageBucket final : public nsISupports, public nsWrapperCache {
 public:
  StorageBucket(nsIGlobalObject* aGlobal, const nsACString& aName, int64_t aId);

  NS_DECL_CYCLE_COLLECTING_ISUPPORTS_FINAL
  NS_DECL_CYCLE_COLLECTION_WRAPPERCACHE_CLASS(StorageBucket)

  // WebIDL Boilerplate
  nsIGlobalObject* GetParentObject() const { return mGlobal; }

  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  // WebIDL Interface
  void GetName(nsAString& aName) const { aName = mName; }

  already_AddRefed<Promise> Persist(ErrorResult& aRv);

  already_AddRefed<Promise> Persisted(ErrorResult& aRv);

  already_AddRefed<Promise> Estimate(ErrorResult& aRv);

  already_AddRefed<Promise> SetExpires(double aExpires, ErrorResult& aRv);

  already_AddRefed<Promise> Expires(ErrorResult& aRv);

 private:
  ~StorageBucket();

  nsCOMPtr<nsIGlobalObject> mGlobal;
  const nsString mName;
  const int64_t mId;
};

}  // namespace dom
}  // namespace mozilla

#endif  // mozilla_dom_StorageBucket_h
