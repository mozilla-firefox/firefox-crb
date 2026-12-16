/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#ifndef TLS_H
#define TLS_H

#include "BaseArray.h"
#include "Mutex.h"

#include "mozilla/ThreadLocal.h"

// On MacOS and Android, the first __thread/thread_local access calls
// malloc, which leads to an infinite loop. So we use pthread-based TLS
// instead, which somehow doesn't have this problem.
#if defined(ANDROID) || defined(XP_DARWIN)
#  define MOZJEMALLOC_USE_PTHREAD 1
#else
#  define MOZJEMALLOC_USE_PTHREAD 0
#endif

//
// Thread local storage abstraction for use within mozjemalloc.  Mozjemalloc
// can't, in general, use other TLS implementations because they eitner
// require static storage (eg C++'s `thread_local` keyword) or may
// themselves call malloc.  This implementation may be used dynamically and
// uses the base allocator for its storage.  Internally it uses a system
// TLS, which one(s) depends on the platform.  Some initialisation functions
// are not safe to call from the allocator because they can cause
// allocation.
//
// Our implementation provides:
//  * TLS that's faster than pthread_getspecific but not as fast as
//    thread_local
//  * Supports destructors
//  * Can be used in anywhere (unlike thread_local).
//  * Won't call malloc except for through system TLS primatives, but these
//    are controlled.
//
// Usage should look something like this
// -------------------------------------
//
// In global initialisation.  Init() is safe during static initialisation
// and required to create TLS variables.  InitLate() may only be called
// after static initialisation.
//
//   gTLS.Init();
//   gTLS.InitLate();
//
// In a declaration such as a class member.
//
//   TLS<MyDataType> mMyData;
//
// Then during initialsation:
//
//   mMyData = gTLS.NewTLS<MyDataType>();
//
// Finally when you want to access it:
//
//  // First get the thread class, which should be called once per "code
//  // path", and can be used to access multiple variables.  It may
//  // allocate, call it outside of any locks.  It may return null if TLS
//  // isn't available (eg: the thread is dying).
//
//  TLSThread* thread = gTLS.GetThread();
//
//  // Then to access your TLS variables.
//
//  mMyData.Get(thread)
//

// On MacOS and Android, the first __thread/thread_local access calls
// malloc, which leads to an infinite loop. So we use pthread-based TLS
// instead, which somehow doesn't have this problem.
#if MOZJEMALLOC_USE_PTHREAD
#  define SAFE_THREAD_LOCAL(T) \
    mozilla::detail::ThreadLocal<T, mozilla::detail::ThreadLocalKeyStorage>
#else
#  define SAFE_THREAD_LOCAL(T) MOZ_THREAD_LOCAL(T)
#endif

// Each thread local variable is given an ID.
typedef uint32_t TLSVarId;

class TLSManager;

// Each thread stores an array of pointers, the thread local variables are
// looked up in these arrays to find that thread's copy.
class TLSThread : public BaseAllocClass {
 private:
  BaseArray<void*> mData;

  // At some point we need to connect to the platform's thread local support
  // to implement our own.  It needs a few things
  //
  //  * Controlled allocation, ideally it wouldn't call malloc at all, but
  //    if it does we need to control when.  That's why MacOS and Android
  //    must use pthreads because if initialised early enough they don't
  //    use malloc.
  //  * Support destructors.
  //  * To control allocation during initialisation we also need to encode a
  //    status value.  We use a tagged pointer to our TLSThread to minimise
  //    memory accesses and particularly pthreads_getspecific calls on hot
  //    paths.
  //
  // Each platform has quirks:
  //
  //  * On Linux accessing TLS before static initialisation completes can
  //    end up being clobbered by later static initialisation.  So
  //    mInitialised is used to guard against that.
  //
  //  * On Windows it works.
  //
  //  * On MacOS the first use of thread_local will try to allocate, using
  //    pthreads solves this.
  //
  //  * On Android the first use of thread_local in each new thread will try
  //    to allocate.  Using pthreads solves this.
  //
#if MOZJEMALLOC_USE_PTHREAD
  static pthread_key_t sThreadKey;
  // A tagged pointer to sThread.
  static pthread_key_t sThreadStatusKey;
#else
  static thread_local TLSThread sThread;
  // A tagged pointer to sThread.
  static thread_local uintptr_t sThreadStatus;
#endif

 public:
  constexpr TLSThread() {}
  ~TLSThread() {
    // The status should point to this object, but sometimes the status may
    // be cleared before this destructor gets to run, in that case it'll
    // look uninitialised.  Setting it to destroyed will (unless it gets
    // cleared again) will prevent TLSThread objects from being created.
    MOZ_ASSERT(reinterpret_cast<TLSThread*>(ReadStatus()) == this ||
               ReadStatus() == STATUS_UNINITIALISED);
    SetStatus(STATUS_DESTROYED);
  }

  void* Get(TLSVarId aId) {
    MOZ_ASSERT(IsRunning());
    if (MOZ_UNLIKELY(mData.Capacity() <= aId)) {
      Grow();
    }

    return mData[aId];
  }

  void Put(TLSVarId aId, void* aData) {
    MOZ_ASSERT(IsRunning());
    if (MOZ_UNLIKELY(mData.Capacity() <= aId)) {
      Grow();
    }

    mData[aId] = aData;
  }

 private:
  enum Status : uintptr_t {
    STATUS_UNINITIALISED = 0,
    STATUS_INITALISING = 1,
    STATUS_DESTROYED = 2,
  };

  static bool Init();

  void Grow();

  static uintptr_t ReadStatus() {
#if MOZJEMALLOC_USE_PTHREAD
    return reinterpret_cast<uintptr_t>(pthread_getspecific(sThreadStatusKey));
#else
    return sThreadStatus;
#endif
  }

  static void SetStatus(uintptr_t status) {
#if MOZJEMALLOC_USE_PTHREAD
    pthread_setspecific(sThreadStatusKey, reinterpret_cast<void*>(status));
#else
    sThreadStatus = status;
#endif
  }

  static TLSThread* InitThread() {
#if MOZJEMALLOC_USE_PTHREAD
    // The status was uninitialised but sThreadKey's data might not be. This
    // could happen if the thread is terminating.
    if (pthread_getspecific(sThreadKey) != nullptr) {
      SetStatus(STATUS_DESTROYED);
      return nullptr;
    }
#endif

    SetStatus(STATUS_INITALISING);
#if MOZJEMALLOC_USE_PTHREAD
    TLSThread* thread = new TLSThread();
    pthread_setspecific(sThreadKey, thread);
#else
    TLSThread* thread = &sThread;
#endif
    thread->Grow();
    SetStatus(reinterpret_cast<uintptr_t>(thread));
    return thread;
  }

  // Must not be called with other locks held.
  static bool IsRunning() { return ReadStatus() > STATUS_DESTROYED; }

  static TLSThread* GetThread() {
    uintptr_t status = ReadStatus();

    switch (status) {
      case STATUS_UNINITIALISED:
        return InitThread();
      case STATUS_INITALISING:
        // Initialising means this is a reenrant call.
      case STATUS_DESTROYED:
        return nullptr;
      default: {
        TLSThread* thread = reinterpret_cast<TLSThread*>(status);

#if MOZJEMALLOC_USE_PTHREAD
        MOZ_ASSERT(thread == pthread_getspecific(sThreadKey));
#else
        MOZ_ASSERT(thread == &sThread);
#endif

        return thread;
      }
    }
  }

  friend class TLSManager;
};

template <typename T>
class TLS;

class TLSManager {
 public:
  constexpr TLSManager() {}

  // This must be called only once to initialise the mutex.  It is safe
  // during static initalisation and required before variables can be
  // created.
  bool Init();

  // This must be called only once to initialise the internal TLS, it is not
  // safe during static initialisation or within a call to malloc().
  bool InitLate();

  // Get the TLSThread object for this thread.  If it returns null then this
  // TLS or this thread is not initialised and TLS isn't available.
  TLSThread* GetThread() {
    // Avoid using TLS during static initialisation by checking
    // mIsInitialised.
    if (!mIsInitialised) {
      return nullptr;
    }

    return TLSThread::GetThread();
  }

  // Create a new TLS variable.
  template <typename T>
  TLS<T> NewTLS() {
    return TLS<T>(NewVarId());
  }

  TLSVarId NumVars() {
    // This is on the slow path, the cost of the lock is okay.
    MutexAutoLock lock(mMutex);
    return mNextVarId;
  }

 private:
  TLSVarId NewVarId() {
    MutexAutoLock lock(mMutex);
    return mNextVarId++;
  }

  bool mIsInitialised = false;

  Mutex mMutex;

  TLSVarId mNextVarId MOZ_GUARDED_BY(mMutex) = 0;
};

extern TLSManager gTLS;

template <typename T>
class TLS {
 public:
  // TLS variables start uninitialised.
  constexpr TLS() {}

  T* Get(TLSThread* aThread) {
    MOZ_ASSERT(mInitialised);
    T* res = reinterpret_cast<T*>(aThread->Get(mVarId));

    // This rarely-taken branch is on the hot path and I don't like it.  But
    // there isn't a thread initialisation path.  Maybe we could do it once
    // per thread*arena, instead of once per thread*variable?
    if (MOZ_UNLIKELY(!res)) {
      // This will be leaked
      res = new (mozilla::fallible) T();
      aThread->Put(mVarId, res);
    }

    return res;
  }

  TLS(const TLS<T>&) = delete;
  TLS<T>& operator=(const TLS<T>&) = delete;

  TLS(TLS<T>&& aOther) : mVarId(aOther.mVarId) {
#ifdef MOZ_DEBUG
    mInitialised = aOther.mInitialised;
    aOther.mInitialised = false;
#endif
  }

  TLS<T>& operator=(TLS<T>&& aOther) {
    mVarId = aOther.mVarId;
#ifdef MOZ_DEBUG
    mInitialised = aOther.mInitialised;
    aOther.mInitialised = false;
#endif
    return *this;
  }

 private:
  explicit TLS(TLSVarId aVarId)
      : mVarId(aVarId)
#ifdef MOZ_DEBUG
        ,
        mInitialised(true)
#endif
  {
  }

  // Should there be copy/move constructors?

  TLSVarId mVarId = 0;
#ifdef MOZ_DEBUG
  bool mInitialised = false;
#endif

  friend class TLSManager;
};

#endif /* ! TLS_H */
