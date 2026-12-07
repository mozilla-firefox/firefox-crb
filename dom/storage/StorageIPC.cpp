/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "StorageIPC.h"

#include "SessionStorageCache.h"
#include "SessionStorageManager.h"
#include "SessionStorageObserver.h"
#include "StorageUtils.h"
#include "mozilla/StoragePrincipalHelper.h"
#include "mozilla/dom/ContentParent.h"
#include "mozilla/dom/LocalStorageCommon.h"
#include "mozilla/ipc/BackgroundChild.h"
#include "mozilla/ipc/BackgroundParent.h"
#include "mozilla/ipc/PBackgroundChild.h"
#include "mozilla/ipc/PBackgroundParent.h"
#include "nsCOMPtr.h"
#include "nsIPrincipal.h"
#include "nsThreadUtils.h"

namespace mozilla::dom {

SessionStorageObserverChild::SessionStorageObserverChild(
    SessionStorageObserver* aObserver)
    : mObserver(aObserver) {
  AssertIsOnOwningThread();
  MOZ_ASSERT(NextGenLocalStorageEnabled());
  MOZ_ASSERT(aObserver);
  aObserver->AssertIsOnOwningThread();

  MOZ_COUNT_CTOR(SessionStorageObserverChild);
}

SessionStorageObserverChild::~SessionStorageObserverChild() {
  AssertIsOnOwningThread();

  MOZ_COUNT_DTOR(SessionStorageObserverChild);
}

void SessionStorageObserverChild::SendDeleteMeInternal() {
  AssertIsOnOwningThread();

  if (mObserver) {
    mObserver->ClearActor();
    mObserver = nullptr;

    // Don't check result here since IPC may no longer be available due to
    // SessionStorageManager (which holds a strong reference to
    // SessionStorageObserver) being destroyed very late in the game.
    PSessionStorageObserverChild::SendDeleteMe();
  }
}

void SessionStorageObserverChild::ActorDestroy(ActorDestroyReason aWhy) {
  AssertIsOnOwningThread();

  if (mObserver) {
    mObserver->ClearActor();
    mObserver = nullptr;
  }
}

mozilla::ipc::IPCResult SessionStorageObserverChild::RecvObserve(
    const nsACString& aTopic, const nsAString& aOriginAttributesPattern,
    const nsACString& aOriginScope) {
  AssertIsOnOwningThread();

  if (StorageObserver* obs = StorageObserver::Self()) {
    obs->Notify(PromiseFlatCString(aTopic).get(), aOriginAttributesPattern,
                aOriginScope);
  }

  return IPC_OK();
}

SessionStorageCacheChild::SessionStorageCacheChild(SessionStorageCache* aCache)
    : mCache(aCache) {
  AssertIsOnOwningThread();
  MOZ_ASSERT(mCache);

  MOZ_COUNT_CTOR(SessionStorageCacheChild);
}

SessionStorageCacheChild::~SessionStorageCacheChild() {
  AssertIsOnOwningThread();

  MOZ_COUNT_DTOR(SessionStorageCacheChild);
}

void SessionStorageCacheChild::SendDeleteMeInternal() {
  AssertIsOnOwningThread();

  if (mCache) {
    mCache->ClearActor();
    mCache = nullptr;

    MOZ_ALWAYS_TRUE(PBackgroundSessionStorageCacheChild::SendDeleteMe());
  }
}

void SessionStorageCacheChild::ActorDestroy(ActorDestroyReason aWhy) {
  AssertIsOnOwningThread();

  if (mCache) {
    mCache->ClearActor();
    mCache = nullptr;
  }
}

SessionStorageManagerChild::SessionStorageManagerChild(
    SessionStorageManager* aSSManager)
    : mSSManager(aSSManager) {
  AssertIsOnOwningThread();
  MOZ_ASSERT(mSSManager);

  MOZ_COUNT_CTOR(SessionStorageManagerChild);
}

SessionStorageManagerChild::~SessionStorageManagerChild() {
  AssertIsOnOwningThread();

  MOZ_COUNT_DTOR(SessionStorageManagerChild);
}

void SessionStorageManagerChild::SendDeleteMeInternal() {
  AssertIsOnOwningThread();

  if (mSSManager) {
    mSSManager->ClearActor();
    mSSManager = nullptr;

    MOZ_ALWAYS_TRUE(PBackgroundSessionStorageManagerChild::SendDeleteMe());
  }
}

void SessionStorageManagerChild::ActorDestroy(ActorDestroyReason aWhy) {
  AssertIsOnOwningThread();

  if (mSSManager) {
    mSSManager->ClearActor();
    mSSManager = nullptr;
  }
}

mozilla::ipc::IPCResult SessionStorageManagerChild::RecvClearStoragesForOrigin(
    const nsACString& aOriginAttrs, const nsACString& aOriginKey) {
  AssertIsOnOwningThread();

  if (mSSManager) {
    mSSManager->ClearStoragesForOrigin(aOriginAttrs, aOriginKey);
  }

  return IPC_OK();
}

SessionStorageObserverParent::SessionStorageObserverParent()
    : mActorDestroyed(false) {
  MOZ_ASSERT(NS_IsMainThread());

  StorageObserver* observer = StorageObserver::Self();
  if (observer) {
    observer->AddSink(this);
  }
}

SessionStorageObserverParent::~SessionStorageObserverParent() {
  MOZ_ASSERT(mActorDestroyed);

  StorageObserver* observer = StorageObserver::Self();
  if (observer) {
    observer->RemoveSink(this);
  }
}

void SessionStorageObserverParent::ActorDestroy(ActorDestroyReason aWhy) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mActorDestroyed);

  mActorDestroyed = true;
}

mozilla::ipc::IPCResult SessionStorageObserverParent::RecvDeleteMe() {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(!mActorDestroyed);

  IProtocol* mgr = Manager();
  if (!PSessionStorageObserverParent::Send__delete__(this)) {
    return IPC_FAIL_NO_REASON(mgr);
  }
  return IPC_OK();
}

nsresult SessionStorageObserverParent::Observe(
    const char* aTopic, const nsAString& aOriginAttributesPattern,
    const nsACString& aOriginScope) {
  MOZ_ASSERT(NS_IsMainThread());

  if (!mActorDestroyed) {
    (void)SendObserve(nsDependentCString(aTopic), aOriginAttributesPattern,
                      aOriginScope);
  }
  return NS_OK;
}

SessionStorageCacheParent::SessionStorageCacheParent(
    const mozilla::ipc::PrincipalInfo& aPrincipalInfo,
    const nsACString& aOriginKey, SessionStorageManagerParent* aActor)
    : mPrincipalInfo(aPrincipalInfo),
      mOriginKey(aOriginKey),
      mManagerActor(aActor) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mManagerActor);
}

SessionStorageCacheParent::~SessionStorageCacheParent() = default;

void SessionStorageCacheParent::ActorDestroy(ActorDestroyReason aWhy) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();

  mManagerActor = nullptr;
}

mozilla::ipc::IPCResult SessionStorageCacheParent::RecvLoad(
    nsTArray<SSSetItemInfo>* aData) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mManagerActor);

  mLoadReceived.Flip();

  RefPtr<BackgroundSessionStorageManager> manager = mManagerActor->GetManager();
  MOZ_ASSERT(manager);

  OriginAttributes attrs;
  MOZ_ALWAYS_TRUE(
      StoragePrincipalHelper::GetOriginAttributes(mPrincipalInfo, attrs));

  nsAutoCString originAttrs;
  attrs.CreateSuffix(originAttrs);

  manager->CopyDataToContentProcess(originAttrs, mOriginKey, *aData);

  return IPC_OK();
}

mozilla::ipc::IPCResult SessionStorageCacheParent::RecvCheckpoint(
    nsTArray<SSWriteInfo>&& aWriteInfos) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mManagerActor);

  RefPtr<BackgroundSessionStorageManager> manager = mManagerActor->GetManager();
  MOZ_ASSERT(manager);

  OriginAttributes attrs;
  StoragePrincipalHelper::GetOriginAttributes(mPrincipalInfo, attrs);

  nsAutoCString originAttrs;
  attrs.CreateSuffix(originAttrs);

  manager->UpdateData(originAttrs, mOriginKey, aWriteInfos);

  return IPC_OK();
}

mozilla::ipc::IPCResult SessionStorageCacheParent::RecvDeleteMe() {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mManagerActor);

  mManagerActor = nullptr;

  IProtocol* mgr = Manager();
  if (!PBackgroundSessionStorageCacheParent::Send__delete__(this)) {
    return IPC_FAIL(
        mgr, "Failed to delete PBackgroundSessionStorageCacheParent actor");
  }
  return IPC_OK();
}

SessionStorageManagerParent::SessionStorageManagerParent(uint64_t aTopContextId)
    : mBackgroundManager(
          BackgroundSessionStorageManager::GetOrCreate(aTopContextId)) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mBackgroundManager);
  mBackgroundManager->AddParticipatingActor(this);
}

SessionStorageManagerParent::~SessionStorageManagerParent() = default;

void SessionStorageManagerParent::ActorDestroy(ActorDestroyReason aWhy) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();

  if (mBackgroundManager) {
    mBackgroundManager->RemoveParticipatingActor(this);
  }

  mBackgroundManager = nullptr;
}

already_AddRefed<PBackgroundSessionStorageCacheParent>
SessionStorageManagerParent::AllocPBackgroundSessionStorageCacheParent(
    const PrincipalInfo& aPrincipalInfo, const nsACString& aOriginKey) {
  return MakeAndAddRef<SessionStorageCacheParent>(aPrincipalInfo, aOriginKey,
                                                  this);
}

BackgroundSessionStorageManager* SessionStorageManagerParent::GetManager()
    const {
  return mBackgroundManager;
}

mozilla::ipc::IPCResult SessionStorageManagerParent::RecvClearStorages(
    const OriginAttributesPattern& aPattern, const nsACString& aOriginScope,
    const DomainMatchingMode& aMode) {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  mBackgroundManager->ClearStorages(aPattern, aOriginScope, aMode);
  return IPC_OK();
}

mozilla::ipc::IPCResult SessionStorageManagerParent::RecvDeleteMe() {
  ::mozilla::ipc::AssertIsOnBackgroundThread();
  MOZ_ASSERT(mBackgroundManager);

  mBackgroundManager->RemoveParticipatingActor(this);

  mBackgroundManager = nullptr;

  IProtocol* mgr = Manager();
  if (!PBackgroundSessionStorageManagerParent::Send__delete__(this)) {
    return IPC_FAIL(
        mgr, "Failed to delete PBackgroundSessionStorageManagerParent actor");
  }
  return IPC_OK();
}

/*******************************************************************************
 * Exported functions
 ******************************************************************************/

PSessionStorageObserverParent* AllocPSessionStorageObserverParent() {
  MOZ_ASSERT(NS_IsMainThread());

  RefPtr<SessionStorageObserverParent> actor =
      new SessionStorageObserverParent();

  // Transfer ownership to IPDL.
  return actor.forget().take();
}

bool RecvPSessionStorageObserverConstructor(
    PSessionStorageObserverParent* aActor) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aActor);

  return true;
}

bool DeallocPSessionStorageObserverParent(
    PSessionStorageObserverParent* aActor) {
  MOZ_ASSERT(NS_IsMainThread());
  MOZ_ASSERT(aActor);

  // Transfer ownership back from IPDL.
  RefPtr<SessionStorageObserverParent> actor =
      dont_AddRef(static_cast<SessionStorageObserverParent*>(aActor));

  return true;
}

already_AddRefed<PBackgroundSessionStorageManagerParent>
AllocPBackgroundSessionStorageManagerParent(const uint64_t& aTopContextId) {
  return MakeAndAddRef<SessionStorageManagerParent>(aTopContextId);
}

}  // namespace mozilla::dom
