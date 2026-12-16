/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#ifndef TLS_H
#define TLS_H

#include "BaseArray.h"
#include "Mutex.h"
#include "RefPtrUtils.h"

#include "mozilla/Maybe.h"
#include "mozilla/ThreadLocal.h"
#include "mozilla/UniquePtr.h"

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
//  mMyData[thread]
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
class TLSVarIdFree : public BaseAllocClass {
 public:
  explicit TLSVarIdFree(TLSVarId aFreeVar) : mFreeVar(aFreeVar) {}

  TLSVarId mFreeVar;
  RedBlackTreeNode<TLSVarIdFree> mRBTreeNode;
};
struct TLSVarIdFreeRBTrait {
  static RedBlackTreeNode<TLSVarIdFree>& GetTreeNode(TLSVarIdFree* aThis) {
    return aThis->mRBTreeNode;
  }

  static Order Compare(TLSVarIdFree* aNode, TLSVarIdFree* aOther) {
    return CompareInt(aNode->mFreeVar, aOther->mFreeVar);
  }

  using SearchKey = TLSVarId;

  static Order Compare(TLSVarId aVar, TLSVarIdFree* aOther) {
    return CompareInt(aVar, aOther->mFreeVar);
  }
};

class TLSManager;

// Before a TLS veriable can be truely destroyed all the threads with local
// versions must first "flush" their local data.  To facilicate this the TLS
// store is "versioned".  When a variable is destroyed the version is
// incremented, threads check if they're at the current version, if not they
// catch up by applying changes.  If version N destroys a variable, then a
// thread flushes its local copy when moving from version N-1 to N.  Once no
// more threads are at version <= N, then the variable can be finally
// deleted.
//
// Versions are represented by a singly linked list of version objects.
// Each object links to the "next" version with a RefPtr and threads
// hold a RefPtr of the most recent version they've seen, in this way a
// Version is destroyed when no more threads need that information and
// therefore its refcount will be zero.
class TLSVersion : public BaseAllocClass, public MallocRefCounted<TLSVersion> {
 public:
  constexpr TLSVersion() {}
  ~TLSVersion();

  void VariableDying(TLSVarId aDyingVar);

  RefPtr<TLSVersion> Next() { return mNext; }

  TLSVarId GetDyingVar() {
    MOZ_ASSERT(mDyingVar);
    return mDyingVar.value();
  }

 private:
  mozilla::Maybe<TLSVarId> mDyingVar;
  RefPtr<TLSVersion> mNext;
};

class TLSData : public BaseAllocClass {
 public:
  // When a thread terminates the TLS data in that thread gets deleted.
  virtual ~TLSData() {}
};

// Each thread stores an array of pointers, the thread local variables are
// looked up in these arrays to find that thread's copy.
class TLSThread : public BaseAllocClass {
 private:
#ifdef MOZ_DEBUG
  static constexpr uint32_t TLS_THREAD_MAGIC = 0x8A5FD969;
  uint32_t mMagic = TLS_THREAD_MAGIC;
#endif

  BaseArray<mozilla::UniquePtr<TLSData>> mData;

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

  RefPtr<TLSVersion> mVersion;

 public:
  constexpr TLSThread() {}
  ~TLSThread() {
    MOZ_ASSERT(mMagic == TLS_THREAD_MAGIC);
#ifdef MOZ_DEBUG
    mMagic = 0;
#endif

    // The status should point to this object, but sometimes the status may
    // be cleared before this destructor gets to run, in that case it'll
    // look uninitialised.  Setting it to destroyed will (unless it gets
    // cleared again) will prevent TLSThread objects from being created.
    MOZ_ASSERT(reinterpret_cast<TLSThread*>(ReadStatus()) == this ||
               ReadStatus() == STATUS_UNINITIALISED);
    SetStatus(STATUS_DESTROYED);
  }

#if MOZJEMALLOC_USE_PTHREAD
  // For pthreads destructors
  static void DestroyThread(void* aThread);
#endif

  mozilla::UniquePtr<TLSData>& operator[](TLSVarId aId) {
    MOZ_ASSERT(IsRunning());
    if (MOZ_UNLIKELY(mData.Capacity() <= aId)) {
      Grow();
    }

    return mData[aId];
  }

  inline bool NeedsUpdate(void* aSharedVersion) {
    return mVersion.get() != aSharedVersion;
  }

  void Update(RefPtr<TLSVersion> aSharedVersion);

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
        MOZ_ASSERT(thread->mMagic == TLS_THREAD_MAGIC);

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

  // Lock the TLS manager before calling fork()
  void Prefork();

  // Unlock after fork.
  void PostforkParent();

  // Reinitialise the lock and reset the thread IDs.
  // XXX Need to "destroy" other threads in a later phase.
  bool PostforkChild();

  // Get the TLSThread object for this thread.  If it returns null then this
  // TLS or this thread is not initialised and TLS isn't available.
  inline TLSThread* GetThread() {
    // Avoid using TLS during static initialisation by checking
    // mIsInitialised.
    if (!mIsInitialised) {
      return nullptr;
    }

    TLSThread* thread = TLSThread::GetThread();
    if (!thread) {
      return nullptr;
    }

    // Read the version without disturbing the ref count since this is the
    // hot path, cast it to void to show that it won't be defererenced.
    MOZ_PUSH_IGNORE_THREAD_SAFETY
    void* first_read = mVersion.get();
    MOZ_POP_THREAD_SAFETY
    if (MOZ_UNLIKELY(thread->NeedsUpdate(first_read))) {
      RefPtr<TLSVersion> version;
      {
        AutoLock lock(mMutex);
        // Re-read the version with the lock held.
        version = mVersion.get();
      }
      // Run update without the lock.
      thread->Update(version);
    }

    return thread;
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

  // The variable is dying and any storage linked to it will need to be
  // freed.
  void VariableDying(TLSVarId aVar);

  // The variable has died, storage reclaimed and it and may now be reused.
  void VariableRecycle(TLSVarId aVar);

  TLSVersion* LatestVersion() MOZ_REQUIRES(mMutex) { return mVersion; }

 private:
  TLSVarId NewVarId();

  bool mIsInitialised = false;

  Mutex mMutex;

  TLSVarId mNextVarId MOZ_GUARDED_BY(mMutex) = 0;
  RedBlackTree<TLSVarIdFree, TLSVarIdFreeRBTrait> mFreeVarIds
      MOZ_GUARDED_BY(mMutex);

  // This is atomic AND guarded by the lock.  It is only ever updated with
  // the lock but it may be read without the lock in GetThread().
  AtomicRefPtr<TLSVersion> mVersion MOZ_GUARDED_BY(mMutex);
};

extern TLSManager gTLS;

template <typename T>
class TLS {
 public:
  // TLS variables start uninitialised.
  constexpr TLS() {}
  ~TLS() { PrepareForDeath(); }

  void PrepareForDeath() {
    if (!mDying && mInitialised) {
      // We cannot destroy other threads TLS data on this thread.  Work
      // thorugh the TLS manager to let those threads destroy their own
      // data.
      gTLS.VariableDying(mVarId);
    }
    mDying = true;
  }

  mozilla::UniquePtr<T>& operator[](TLSThread* aThread) {
    MOZ_ASSERT(mInitialised);
    return reinterpret_cast<mozilla::UniquePtr<T>&>((*aThread)[mVarId]);
  }

  TLS(const TLS<T>&) = delete;
  TLS<T>& operator=(const TLS<T>&) = delete;

  TLS(TLS<T>&& aOther)
      : mVarId(aOther.mVarId),
        mInitialised(aOther.mInitialised),
        mDying(aOther.mDying) {
    aOther.mInitialised = false;
  }
  TLS<T>& operator=(TLS<T>&& aOther) {
    PrepareForDeath();

    mVarId = aOther.mVarId;
    mInitialised = aOther.mInitialised;
    mDying = aOther.mDying;

    aOther.mInitialised = false;

    return *this;
  }

 private:
  explicit TLS(TLSVarId aVarId) : mVarId(aVarId), mInitialised(true) {}

  // Should there be copy/move constructors?

  TLSVarId mVarId = 0;
  bool mInitialised = false;
  bool mDying = false;

  friend class TLSManager;
};

#endif /* ! TLS_H */
