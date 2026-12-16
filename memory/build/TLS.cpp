/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#include "TLS.h"

void TLSVersion::VariableDying(TLSVarId aDyingVar) {
  MOZ_ASSERT(!mNext);
  MOZ_ASSERT(!mDyingVar);
  mNext = new TLSVersion();
  mDyingVar = Some(aDyingVar);
}

constinit TLSManager gTLS;

#if MOZJEMALLOC_USE_PTHREAD
pthread_key_t TLSThread::sThreadKey;
pthread_key_t TLSThread::sThreadStatusKey;
#else
thread_local TLSThread TLSThread::sThread;
thread_local uintptr_t TLSThread::sThreadStatus;
#endif

#if MOZJEMALLOC_USE_PTHREAD
void TLSThread::DestroyThread(void* aThread) {
  if (aThread) {
    delete reinterpret_cast<TLSThread*>(aThread);
  }
  pthread_setspecific(sThreadKey, nullptr);
}
#endif

bool TLSThread::Init() {
#if MOZJEMALLOC_USE_PTHREAD
  bool res = 0 == pthread_key_create(&TLSThread::sThreadKey, DestroyThread);
  MOZ_ASSERT(res);
  if (!res) {
    return false;
  }

  res = 0 == pthread_key_create(&TLSThread::sThreadStatusKey, nullptr);
  MOZ_ASSERT(res);
  return res;
#else
  return true;
#endif
}

bool TLSManager::Init() {
  bool res = mMutex.Init();
  MOZ_ASSERT(res);
  if (!res) {
    return false;
  }

  MOZ_PUSH_IGNORE_THREAD_SAFETY
  mVersion = new TLSVersion();
  MOZ_POP_THREAD_SAFETY

  return TLSThread::Init();
}

bool TLSManager::InitLate() {
  MOZ_ASSERT(!mIsInitialised);
  mIsInitialised = true;

  // Initialise the internal thread-local variables this may allocate but
  // that's okay.
  GetThread();

  return true;
}

void TLSManager::VariableDying(TLSVarId aVar) {
  MutexAutoLock lock(mMutex);

  // Threads need to destroy their own TLS data before the variable can be
  // fully deleted.  Threads need to know what data has been destroyed and
  // what hasn't.  This works with versioning.  the TLSManager knows the
  // current version and therefore which objects are "alive".  Each thread
  // tracks the version that it has updated to.  If a thread's version is
  // lesser-than the TLSManager's version then it must update which will
  // involve releasing TLS data.
  mVersion->VariableDying(aVar);
  mVersion = mVersion->Next();
}

void TLSThread::Grow() {
  if (mData.Capacity() < gTLS.NumVars()) {
    size_t min_size = gTLS.NumVars();
    size_t size;
    if (min_size < 4_KiB / sizeof(decltype(mData)::value_type)) {
      // Use geometric growth
      size = std::max(RoundUpPow2(min_size), size_t(8));
    } else {
      // Use linear growth
      size_t factor_minus_1 = (4_KiB / sizeof(decltype(mData)::value_type)) - 1;
      size = (min_size + factor_minus_1) & ~factor_minus_1;
    }
    MOZ_ASSERT(size >= gTLS.NumVars());
    mData.GrowTo(size);
  }
}

void TLSThread::Update(RefPtr<TLSVersion> aSharedVersion) {
  if (!mVersion) {
    // First execution on this thread jumps to the latest version.
    mVersion = aSharedVersion;
  } else {
    while (mVersion != aSharedVersion) {
      TLSVarId dying_var = mVersion->GetDyingVar();
      if (mData.Capacity() > dying_var) {
        // Calls the data's destructor.
        mData[dying_var] = nullptr;
      }

      mVersion = mVersion->Next();
      MOZ_ASSERT(mVersion);
    }
  }
}
