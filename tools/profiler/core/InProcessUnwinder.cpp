/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim:set ts=2 sw=2 sts=2 et cindent: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "InProcessUnwinder.h"

#ifdef MOZ_GECKO_PROFILER_UNWIND
extern "C" {
void* profiler_unwind_create_unwinder();
void profiler_unwind_destroy_unwinder(void* unwinder);
void* profiler_unwind_create_unwinder_cache();
void profiler_unwind_destroy_unwinder_cache(void* cache);

#  if defined(XP_DARWIN)
void profiler_unwind_add_module_macho(void* unwinder, const void* base_ptr);
void profiler_unwind_remove_module_macho(void* unwinder, const void* base_ptr);
#  endif

#  if defined(__aarch64__)
void profiler_unwind_walk_stack_aarch64(
    const void* unwinder, uint64_t pc, uint64_t lr, uint64_t fp,
    const uint64_t* const sp, const uint64_t* const stack_base, void* cache,
    uintptr_t* output_pc_buf, uintptr_t* output_sp_buf, size_t output_buf_len,
    size_t* output_count);
#  elif defined(__x86_64__)
void profiler_unwind_walk_stack_x86_64(
    const void* unwinder, uint64_t ip, uint64_t bp, const uint64_t* const sp,
    const uint64_t* const stack_base, void* cache, uintptr_t* output_pc_buf,
    uintptr_t* output_sp_buf, size_t output_buf_len, size_t* output_count);
#  endif
}
#endif

namespace mozilla::profiler {

MOZ_RUNINIT StaticDataMutex<Maybe<InProcessUnwinder>>
    sInProcessUnwinderSingleton("sInProcessUnwinderSingleton");

Maybe<LockedUnwinder> GetInProcessUnwinderSingleton() {
#ifdef MOZ_GECKO_PROFILER_UNWIND
  {
    auto lockedUnwinder = sInProcessUnwinderSingleton.Lock();
    if (lockedUnwinder->isSome()) {
      return Some(LockedUnwinder(std::move(lockedUnwinder)));
    }
    MOZ_RELEASE_ASSERT(lockedUnwinder->isNothing());
    *lockedUnwinder = InProcessUnwinder::Create();
    MOZ_RELEASE_ASSERT(lockedUnwinder->isSome());
  }
  PlatformInitInProcessUnwinderSingleton();
  return GetInProcessUnwinderSingleton();
#else
  return {};
#endif
}

/* static */ Maybe<InProcessUnwinder> InProcessUnwinder::Create() {
#ifdef MOZ_GECKO_PROFILER_UNWIND
  void* unwinderHandle = profiler_unwind_create_unwinder();
  void* cacheHandle = profiler_unwind_create_unwinder_cache();
  return Some(InProcessUnwinder(unwinderHandle, cacheHandle));
#else
  return {};
#endif
}

InProcessUnwinder::InProcessUnwinder(void* aUnwinderHandle, void* aCacheHandle)
    : mUnwinderHandle(aUnwinderHandle), mCacheHandle(aCacheHandle) {}

InProcessUnwinder::InProcessUnwinder(InProcessUnwinder&& aOther)
    : mUnwinderHandle(aOther.mUnwinderHandle),
      mCacheHandle(aOther.mCacheHandle) {
  aOther.mUnwinderHandle = nullptr;
  aOther.mCacheHandle = nullptr;
}

InProcessUnwinder& InProcessUnwinder::operator=(InProcessUnwinder&& aOther) {
#ifdef MOZ_GECKO_PROFILER_UNWIND
  if (mUnwinderHandle && mCacheHandle) {
    profiler_unwind_destroy_unwinder(mUnwinderHandle);
    profiler_unwind_destroy_unwinder_cache(mCacheHandle);
  }
#endif
  mUnwinderHandle = aOther.mUnwinderHandle;
  mCacheHandle = aOther.mCacheHandle;
  aOther.mUnwinderHandle = nullptr;
  aOther.mCacheHandle = nullptr;
  return *this;
}

InProcessUnwinder::~InProcessUnwinder() {
#ifdef MOZ_GECKO_PROFILER_UNWIND
  if (mUnwinderHandle && mCacheHandle) {
    profiler_unwind_destroy_unwinder(mUnwinderHandle);
    profiler_unwind_destroy_unwinder_cache(mCacheHandle);
  }
#endif
}

#if defined(XP_DARWIN)
void InProcessUnwinder::AddModuleMachO(const void* aModuleBasePtr) {
#  ifdef MOZ_GECKO_PROFILER_UNWIND
  profiler_unwind_add_module_macho(mUnwinderHandle, aModuleBasePtr);
#  endif
}

void InProcessUnwinder::RemoveModuleMachO(const void* aModuleBasePtr) {
#  ifdef MOZ_GECKO_PROFILER_UNWIND
  profiler_unwind_remove_module_macho(mUnwinderHandle, aModuleBasePtr);
#  endif
}
#endif

#if defined(__aarch64__)
// RUNS IN NO-MALLOC CONTEXT
void InProcessUnwinder::WalkStackAarch64(/*OUT*/ uintptr_t* aFramePCs,
                                         /*OUT*/ uintptr_t* aFrameSPs,
                                         /*OUT*/ size_t* aFramesUsed,
                                         size_t aFramesAvail, size_t aPC,
                                         size_t aLR, size_t aFP,
                                         const uint64_t* aSP,
                                         const uint64_t* aStackBase) {
#  ifdef MOZ_GECKO_PROFILER_UNWIND
  profiler_unwind_walk_stack_aarch64(mUnwinderHandle, aPC, aLR, aFP, aSP,
                                     aStackBase, mCacheHandle, aFramePCs,
                                     aFrameSPs, aFramesAvail, aFramesUsed);
#  endif
}
#elif defined(__x86_64__)
// RUNS IN NO-MALLOC CONTEXT
void InProcessUnwinder::WalkStackX86_64(/*OUT*/ uintptr_t* aFramePCs,
                                        /*OUT*/ uintptr_t* aFrameSPs,
                                        /*OUT*/ size_t* aFramesUsed,
                                        size_t aFramesAvail, size_t aIP,
                                        size_t aBP, const uint64_t* aSP,
                                        const uint64_t* aStackBase) {
#  ifdef MOZ_GECKO_PROFILER_UNWIND
  profiler_unwind_walk_stack_x86_64(mUnwinderHandle, aIP, aBP, aSP, aStackBase,
                                    mCacheHandle, aFramePCs, aFrameSPs,
                                    aFramesAvail, aFramesUsed);
#  endif
}
#endif

}  // namespace mozilla::profiler
