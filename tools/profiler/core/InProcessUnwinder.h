/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim:set ts=2 sw=2 sts=2 et cindent: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef INPROCESSUNWINDER_H
#define INPROCESSUNWINDER_H

#include <stdint.h>
#include <cstddef>

#include "mozilla/DataMutex.h"
#include "mozilla/Maybe.h"

namespace mozilla::profiler {

class InProcessUnwinder final {
 public:
  static Maybe<InProcessUnwinder> Create();
  ~InProcessUnwinder();

  InProcessUnwinder(const InProcessUnwinder& aOther) = delete;
  InProcessUnwinder& operator=(const InProcessUnwinder& aOther) = delete;

  InProcessUnwinder(InProcessUnwinder&& aOther);
  InProcessUnwinder& operator=(InProcessUnwinder&& aOther);

#if defined(XP_DARWIN)
  void AddModuleMachO(const void* aModuleBasePtr);
  void RemoveModuleMachO(const void* aModuleBasePtr);
#endif

  // RUNS IN NO-MALLOC CONTEXT
#if defined(__aarch64__)
  void WalkStackAarch64(/*OUT*/ uintptr_t* aFramePCs,
                        /*OUT*/ uintptr_t* aFrameSPs,
                        /*OUT*/ size_t* aFramesUsed, size_t aFramesAvail,
                        size_t aPC, size_t aLR, size_t aFP, const uint64_t* aSP,
                        const uint64_t* aStackBase);
#elif defined(__x86_64__)
  void WalkStackX86_64(/*OUT*/ uintptr_t* aFramePCs,
                       /*OUT*/ uintptr_t* aFrameSPs,
                       /*OUT*/ size_t* aFramesUsed, size_t aFramesAvail,
                       size_t aIP, size_t aBP, const uint64_t* aSP,
                       const uint64_t* aStackBase);
#endif

 private:
  InProcessUnwinder(void* aUnwinderHandle, void* aCacheHandle);

  void* mUnwinderHandle = nullptr;
  void* mCacheHandle = nullptr;
};

class MOZ_STACK_CLASS LockedUnwinder {
 public:
  InProcessUnwinder* operator->() const& { return &ref(); }
  InProcessUnwinder* operator->() const&& = delete;

  InProcessUnwinder& operator*() const& { return ref(); }
  InProcessUnwinder& operator*() const&& = delete;

  // Like RefPtr, make this act like its underlying raw pointer type
  // whenever it is used in a context where a raw pointer is expected.
  operator InProcessUnwinder*() const& { return &ref(); }

  // Like RefPtr, don't allow implicit conversion of temporary to raw pointer.
  operator InProcessUnwinder*() const&& = delete;

  InProcessUnwinder& ref() const& { return mAutoLock.ref().ref(); }
  InProcessUnwinder& ref() const&& = delete;

  LockedUnwinder(const LockedUnwinder& aOther) = delete;
  LockedUnwinder(LockedUnwinder&& aOther)
      : mAutoLock(std::move(aOther.mAutoLock)) {}

  ~LockedUnwinder() = default;

  explicit LockedUnwinder(
      mozilla::StaticDataMutex<Maybe<InProcessUnwinder>>::AutoLock&& aAutoLock)
      : mAutoLock(std::move(aAutoLock)) {}

 private:
  mozilla::StaticDataMutex<Maybe<InProcessUnwinder>>::AutoLock mAutoLock;
};

Maybe<LockedUnwinder> GetInProcessUnwinderSingleton();
void PlatformInitInProcessUnwinderSingleton();

}  // namespace mozilla::profiler

#endif
