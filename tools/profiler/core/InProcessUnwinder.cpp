/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim:set ts=2 sw=2 sts=2 et cindent: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "InProcessUnwinder.h"

#include "js/ProfilingFrameIterator.h"
#include "mozilla/Atomics.h"

#if defined(MOZ_GECKO_PROFILER_UNWIND) && defined(XP_DARWIN)
#  include <mach-o/dyld.h>
#endif

#ifdef MOZ_GECKO_PROFILER_UNWIND
extern "C" {
void* profiler_unwind_create_unwinder();
void* profiler_unwind_create_walker(const void* unwinder);
void profiler_unwind_destroy_walker(void* walker);
void profiler_unwind_add_jit_code_range(const void* unwinder, uintptr_t start,
                                        size_t len);

#  if defined(XP_DARWIN)
void profiler_unwind_add_module_macho(const void* unwinder,
                                      const void* base_ptr);
void profiler_unwind_remove_module_macho(const void* unwinder,
                                         const void* base_ptr);
#  endif

#  if defined(XP_LINUX) || defined(XP_FREEBSD)
void profiler_unwind_refresh_modules_elf(const void* unwinder);
#  endif

// `walker` is a walker from profiler_unwind_create_walker, or null to walk
// with a walker that is made for this walk.
#  if defined(__aarch64__)
void profiler_unwind_walk_stack_aarch64(
    const void* unwinder, void* walker, uint64_t pc, uint64_t lr, uint64_t fp,
    const uint64_t* const sp, const uint64_t* const stack_base,
    uintptr_t* output_pc_buf, uintptr_t* output_sp_buf, size_t output_buf_len,
    size_t* output_count);
#  elif defined(__x86_64__)
void profiler_unwind_walk_stack_x86_64(
    const void* unwinder, void* walker, uint64_t ip, uint64_t bp,
    const uint64_t* const sp, const uint64_t* const stack_base,
    uintptr_t* output_pc_buf, uintptr_t* output_sp_buf, size_t output_buf_len,
    size_t* output_count);
#  elif (defined(__riscv) && __riscv_xlen == 64) || defined(__loongarch64) || \
      defined(__mips64)
void profiler_unwind_walk_stack_riscv64_loongarch64_mips64(
    const void* unwinder, void* walker, uint64_t pc, uint64_t ra, uint64_t fp,
    const uint64_t* const sp, const uint64_t* const stack_base,
    uintptr_t* output_pc_buf, uintptr_t* output_sp_buf, size_t output_buf_len,
    size_t* output_count);
#  endif
}
#endif

namespace mozilla::profiler {

#ifdef MOZ_GECKO_PROFILER_UNWIND

// A framehop_in_process::Unwinder. Set once, and never freed: dyld callbacks
// and walks can run at any time, even during shutdown.
static Atomic<void*> sUnwinder;

static Atomic<bool> sHasJitCodeRange;

#  if defined(XP_DARWIN)
static void AddModuleToUnwinder(const struct mach_header* aHeader,
                                intptr_t aVmaddrSlide) {
  profiler_unwind_add_module_macho(sUnwinder, aHeader);
}

static void RemoveModuleFromUnwinder(const struct mach_header* aHeader,
                                     intptr_t aVmaddrSlide) {
  profiler_unwind_remove_module_macho(sUnwinder, aHeader);
}
#  endif

static bool CreateInProcessUnwinder() {
  sUnwinder = profiler_unwind_create_unwinder();
#  if defined(XP_DARWIN)
  // dyld calls the add callback for each loaded image right away, on this
  // thread, and then on each thread that loads or unloads an image.
  _dyld_register_func_for_add_image(AddModuleToUnwinder);
  _dyld_register_func_for_remove_image(RemoveModuleFromUnwinder);
#  endif
  return true;
}

void EnsureInProcessUnwinder() {
  static const bool sCreated = CreateInProcessUnwinder();
  (void)sCreated;
  // Fill the module list now, so that backtraces have native frames before
  // the sampler thread's first refresh.
  RefreshInProcessUnwinder();
}

bool RefreshInProcessUnwinder() {
  void* unwinder = sUnwinder;
  if (!unwinder) {
    return false;
  }
#  if defined(XP_LINUX) || defined(XP_FREEBSD)
  profiler_unwind_refresh_modules_elf(unwinder);
#  endif
  if (!sHasJitCodeRange) {
    const void* start;
    size_t length;
    if (JS::GetJitCodeRange(&start, &length)) {
      // Two threads may add the range at the same time. The second one
      // replaces the first one's range with the same range.
      profiler_unwind_add_jit_code_range(
          unwinder, reinterpret_cast<uintptr_t>(start), length);
      sHasJitCodeRange = true;
    }
  }
  return true;
}

/* static */ Maybe<UnwinderWalker> UnwinderWalker::ForCurrentThread() {
  if (!sUnwinder) {
    return Nothing();
  }
  return Some(UnwinderWalker(nullptr));
}

/* static */ Maybe<UnwinderWalker> UnwinderWalker::ForSuspendedThread() {
  void* unwinder = sUnwinder;
  if (!unwinder) {
    return Nothing();
  }
  return Some(UnwinderWalker(profiler_unwind_create_walker(unwinder)));
}

UnwinderWalker::UnwinderWalker(UnwinderWalker&& aOther)
    : mWalker(aOther.mWalker) {
  aOther.mWalker = nullptr;
}

UnwinderWalker::~UnwinderWalker() {
  if (mWalker) {
    profiler_unwind_destroy_walker(mWalker);
  }
}

#  if defined(__aarch64__)
// RUNS IN NO-MALLOC CONTEXT
void UnwinderWalker::WalkStackAarch64(/*OUT*/ uintptr_t* aFramePCs,
                                      /*OUT*/ uintptr_t* aFrameSPs,
                                      /*OUT*/ size_t* aFramesUsed,
                                      size_t aFramesAvail, size_t aPC,
                                      size_t aLR, size_t aFP,
                                      const uint64_t* aSP,
                                      const uint64_t* aStackBase) {
  profiler_unwind_walk_stack_aarch64(sUnwinder, mWalker, aPC, aLR, aFP, aSP,
                                     aStackBase, aFramePCs, aFrameSPs,
                                     aFramesAvail, aFramesUsed);
}
#  elif defined(__x86_64__)
// RUNS IN NO-MALLOC CONTEXT
void UnwinderWalker::WalkStackX86_64(/*OUT*/ uintptr_t* aFramePCs,
                                     /*OUT*/ uintptr_t* aFrameSPs,
                                     /*OUT*/ size_t* aFramesUsed,
                                     size_t aFramesAvail, size_t aIP,
                                     size_t aBP, const uint64_t* aSP,
                                     const uint64_t* aStackBase) {
  profiler_unwind_walk_stack_x86_64(sUnwinder, mWalker, aIP, aBP, aSP,
                                    aStackBase, aFramePCs, aFrameSPs,
                                    aFramesAvail, aFramesUsed);
}
#  elif (defined(__riscv) && __riscv_xlen == 64) || defined(__loongarch64) || \
      defined(__mips64)
// RUNS IN NO-MALLOC CONTEXT
void UnwinderWalker::WalkStackRiscv64LoongArch64Mips64(
    /*OUT*/ uintptr_t* aFramePCs,
    /*OUT*/ uintptr_t* aFrameSPs,
    /*OUT*/ size_t* aFramesUsed, size_t aFramesAvail, size_t aPC, size_t aRA,
    size_t aFP, const uint64_t* aSP, const uint64_t* aStackBase) {
  profiler_unwind_walk_stack_riscv64_loongarch64_mips64(
      sUnwinder, mWalker, aPC, aRA, aFP, aSP, aStackBase, aFramePCs, aFrameSPs,
      aFramesAvail, aFramesUsed);
}
#  endif

#else  // MOZ_GECKO_PROFILER_UNWIND

void EnsureInProcessUnwinder() {}

bool RefreshInProcessUnwinder() { return false; }

/* static */ Maybe<UnwinderWalker> UnwinderWalker::ForCurrentThread() {
  return Nothing();
}

/* static */ Maybe<UnwinderWalker> UnwinderWalker::ForSuspendedThread() {
  return Nothing();
}

UnwinderWalker::UnwinderWalker(UnwinderWalker&& aOther)
    : mWalker(aOther.mWalker) {}

UnwinderWalker::~UnwinderWalker() = default;

#endif  // MOZ_GECKO_PROFILER_UNWIND

}  // namespace mozilla::profiler
