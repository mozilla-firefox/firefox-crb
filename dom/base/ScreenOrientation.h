/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_ScreenOrientation_h
#define mozilla_dom_ScreenOrientation_h

#include "mozilla/DOMEventTargetHelper.h"
#include "mozilla/HalScreenConfiguration.h"
#include "mozilla/MozPromise.h"
#include "mozilla/dom/BindingDeclarations.h"
#include "mozilla/dom/ScreenOrientationBinding.h"

class nsScreen;

namespace mozilla::dom {

class CanonicalBrowsingContext;
class Promise;

class ScreenOrientation final : public DOMEventTargetHelper {
  // nsScreen has deprecated API that shares implementation.
  friend class ::nsScreen;

 public:
  NS_DECL_ISUPPORTS_INHERITED
  NS_DECL_CYCLE_COLLECTION_CLASS_INHERITED(ScreenOrientation,
                                           mozilla::DOMEventTargetHelper)

  IMPL_EVENT_HANDLER(change)

  // Called when the orientation may have changed.
  void MaybeChanged();

  // Called when we might need to dispatch orientation change event.
  void MaybeDispatchChangeEvent(BrowsingContext* aBrowsingContext);

  // Called when we might need to dispatch orientation change events
  // in case of orientation override being set, updated or removed.
  MOZ_CAN_RUN_SCRIPT void MaybeDispatchEventsForOverride(
      BrowsingContext* aBrowsingContext, bool aOldHasOrientationOverride,
      bool aOverrideIsDifferentThanDevice);

 private:
  ScreenOrientation(nsPIDOMWindowInner* aWindow, nsScreen* aScreen);

 public:
  static already_AddRefed<ScreenOrientation> Create(nsPIDOMWindowInner* aWindow,
                                                    nsScreen* aScreen);

  already_AddRefed<Promise> Lock(OrientationLockType aOrientation,
                                 ErrorResult& aRv);

  void Unlock(ErrorResult& aRv);

  // DeviceType and DeviceAngle gets the current type and angle of the device.
  OrientationType DeviceType(CallerType aCallerType) const;
  uint16_t DeviceAngle(CallerType aCallerType) const;

  // GetType and GetAngle gets the type and angle of the responsible document
  // (as defined in specification).
  OrientationType GetType(CallerType aCallerType, ErrorResult& aRv) const;
  uint16_t GetAngle(CallerType aCallerType, ErrorResult& aRv) const;

  JSObject* WrapObject(JSContext* aCx,
                       JS::Handle<JSObject*> aGivenProto) override;

  // Rejects aDocument's pending lock promise with an AbortError and releases
  // the lock aDocument's ScreenOrientation holds, once the document is hidden
  // or, for a lock taken while fullscreen, leaves fullscreen.
  static void ReleaseLock(Document* aDocument, const nsACString& aAbortReason);

  // Asks the device to lock aTop to aOrientation for the document with inner
  // window ID aOwnerWindowId, and records the lock once the device accepts it.
  // An inactive aTop keeps it pending, and settles the returned promise once it
  // becomes active and the device answers.
  static RefPtr<GenericNonExclusivePromise> LockInParent(
      CanonicalBrowsingContext* aTop, uint64_t aOwnerWindowId,
      hal::ScreenOrientation aOrientation);
  // Releases aTop's lock and cancels its pending lock request, whichever
  // document made them, as unlock() does.
  static void UnlockInParent(CanonicalBrowsingContext* aTop);
  // Releases aTop's lock and cancels its pending lock request, each only if
  // the document with inner window ID aOwnerWindowId made it.
  static void ReleaseLockInParent(CanonicalBrowsingContext* aTop,
                                  uint64_t aOwnerWindowId);
  // Cancels aTop's pending lock request if the document with inner window ID
  // aOwnerWindowId made it, as another lock() call aborting its promise does.
  static void CancelLockRequestInParent(CanonicalBrowsingContext* aTop,
                                        uint64_t aOwnerWindowId);
  // Asks the device for aTop's lock, or sends its pending lock request again,
  // if aTop is active.
  static void ApplyLockInParent(CanonicalBrowsingContext* aTop);
  // Unlocks the device if aTop made its last lock request.
  static void DiscardLockInParent(CanonicalBrowsingContext* aTop);

  static void AbortInProcessOrientationPromises(
      BrowsingContext* aBrowsingContext);

  // Dispatch change event then resolve the promise.
  // aBrowsingContext must be top level in process.
  static void DispatchChangeEventToChildren(BrowsingContext* aBrowsingContext);

 private:
  virtual ~ScreenOrientation();

  // Listener to unlock orientation if we leave fullscreen.
  class FullscreenEventListener;

  // Listener to update document's orienation lock when document becomes
  // visible.
  class VisibleEventListener;

  // Task to run step to lock orientation as defined in specification.
  class LockOrientationTask;

  enum LockPermission { LOCK_DENIED, FULLSCREEN_LOCK_ALLOWED, LOCK_ALLOWED };

  // This method calls into the HAL to lock the device and sets
  // up listeners for full screen change.
  RefPtr<GenericNonExclusivePromise> LockDeviceOrientation(
      hal::ScreenOrientation aOrientation, bool aIsFullscreen);

  void CleanupFullscreenListener();
  void ReleaseOwnLock();
  void CancelOwnLockRequest();

  // Sends aOrientation for aDocument to the parent, which applies and records
  // it with LockInParent.
  static RefPtr<GenericNonExclusivePromise> SendLockRequest(
      Document* aDocument, hal::ScreenOrientation aOrientation);
  // Sends aDocument's unlock() to the parent, which runs UnlockInParent.
  static void SendUnlockRequest(Document* aDocument);
  static RefPtr<GenericNonExclusivePromise> UpdateActiveOrientationLock(
      uint64_t aTopId, hal::ScreenOrientation aOrientation);
  // Sends aTop's pending lock request to the device.
  static void SendPendingLock(CanonicalBrowsingContext* aTop);
  static void RecordLock(CanonicalBrowsingContext* aTop,
                         hal::ScreenOrientation aOrientation,
                         uint64_t aOwnerWindowId);

  // This method performs the same function as |Lock| except it takes
  // a hal::ScreenOrientation argument instead of an OrientationType.
  // This method exists in order to share implementation with nsScreen that
  // uses ScreenOrientation.
  already_AddRefed<Promise> LockInternal(hal::ScreenOrientation aOrientation,
                                         ErrorResult& aRv);

  nsCOMPtr<nsIRunnable> DispatchChangeEventAndResolvePromise();
  // Fires the change event. If aPromise is still the document's pending
  // promise, it is taken before the listeners run, so a lock() or unlock()
  // from them does not abort it, and resolved after them.
  void DispatchChangeEventThenResolve(RefPtr<Promise> aPromise);

  // The common safety checks
  static bool CommonSafetyChecks(nsPIDOMWindowInner* aOwner,
                                 Document* aDocument, ErrorResult& aRv);

  static LockPermission GetLockOrientationPermission(nsPIDOMWindowInner* aOwner,
                                                     Document* aDocument);

  // Gets the responsible document as defined in the spec.
  Document* GetResponsibleDocument() const;

  RefPtr<nsScreen> mScreen;
  RefPtr<FullscreenEventListener> mFullscreenListener;
  RefPtr<VisibleEventListener> mVisibleListener;
  OrientationType mType{};
  uint16_t mAngle{};
  // Whether this object may own the top's lock or pending request, so it
  // releases on pagehide or fullscreen exit.
  bool mSentLockRequest = false;
  // Lock requests sent to the device and not answered yet. A change event that
  // arrives meanwhile is held, and the answer for the pending lock promise, or
  // the one that brings this back to zero, fires it, so the promise is settled
  // the same way whether the rotation or the device's answer comes first.
  uint32_t mUnansweredLockRequests = 0;
  bool mChangeEventHeld = false;
  // An accepted lock's promise that waits for its rotation. The next change
  // event resolves it after its listeners.
  RefPtr<Promise> mLockResolvedAfterChangeEvent;
};

}  // namespace mozilla::dom

#endif  // mozilla_dom_ScreenOrientation_h
