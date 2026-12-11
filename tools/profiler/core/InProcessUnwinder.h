/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim:set ts=2 sw=2 sts=2 et cindent: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef INPROCESSUNWINDER_H
#define INPROCESSUNWINDER_H

#include <stdint.h>
#include <cstddef>

#include "mozilla/Attributes.h"
#include "mozilla/Maybe.h"

// The framehop-based unwinder is a process-wide singleton. It is created when
// the profiler first starts with the StackWalk feature, and stays until the
// process exits.
//
// Any thread can walk a stack or change the module list at any time. A walk
// uses the module list as it was when its UnwinderWalker was created, and
// doesn't allocate, free or take locks. So several threads can walk at the
// same time, and a walk can run while the walked thread is suspended,
// whatever locks it holds.

namespace mozilla::profiler {

// Creates the unwinder if it doesn't exist yet. Don't hold any profiler mutex:
// on macOS, this registers dyld callbacks, which run under dyld's lock.
void EnsureInProcessUnwinder();

// Brings the module list up to date on platforms without load and unload
// notifications, and adds SpiderMonkey's JIT code range once the JS engine
// has reserved it. Returns false if there is no unwinder.
//
// Don't call it while a thread is suspended for sampling, or from inside
// dlopen or dlclose: on Linux it takes the dynamic linker's lock and
// allocates.
bool RefreshInProcessUnwinder();

// Walks stacks with the unwinder.
class MOZ_STACK_CLASS UnwinderWalker final {
 public:
  // For walks of the current thread's stack. Each walk uses the module list
  // as it is when the walk starts. Returns Nothing if there is no unwinder.
  static Maybe<UnwinderWalker> ForCurrentThread();

  // For walks of a thread that the caller suspends. This uses the module list
  // as it is now until it is destroyed. Create it before suspending the
  // thread, because it may allocate, and destroy it after resuming the
  // thread, because it may free. On macOS, a thread that unloads a library
  // waits until it is destroyed. Returns Nothing if there is no unwinder.
  static Maybe<UnwinderWalker> ForSuspendedThread();

  UnwinderWalker(UnwinderWalker&& aOther);
  UnwinderWalker& operator=(UnwinderWalker&& aOther) = delete;
  UnwinderWalker(const UnwinderWalker& aOther) = delete;
  UnwinderWalker& operator=(const UnwinderWalker& aOther) = delete;
#ifdef MOZ_GECKO_PROFILER_UNWIND
  ~UnwinderWalker();
#else
  ~UnwinderWalker() = default;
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
#elif (defined(__riscv) && __riscv_xlen == 64) || defined(__loongarch64) || \
    defined(__mips64)
  void WalkStackRiscv64LoongArch64Mips64(/*OUT*/ uintptr_t* aFramePCs,
                                         /*OUT*/ uintptr_t* aFrameSPs,
                                         /*OUT*/ size_t* aFramesUsed,
                                         size_t aFramesAvail, size_t aPC,
                                         size_t aRA, size_t aFP,
                                         const uint64_t* aSP,
                                         const uint64_t* aStackBase);
#endif

 private:
  explicit UnwinderWalker(void* aWalker) : mWalker(aWalker) {}

  // A framehop_in_process::Walker, or null if each walk makes its own.
  void* mWalker;
};

}  // namespace mozilla::profiler

#endif
