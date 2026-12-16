/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <random>
#include <thread>
#include <vector>

#include "mozilla/gtest/MozHelpers.h"
#include "mozmemory.h"

#include "gtest/gtest.h"
#include "gtest/MozGTestBench.h"

using namespace mozilla;

// Test raw malloc() throughput for objects of a specific size.
class JETestAllocation : public AbstractTest {
 private:
  size_t mObjSize;
  size_t mObjCount;
  std::vector<void*> mData;

 public:
  JETestAllocation(size_t aObjSize, size_t aObjCount)
      : mObjSize(aObjSize), mObjCount(aObjCount) {}

  void Setup() override { mData.reserve(mObjCount); }

  void Teardown() override {
    for (void* a : mData) {
      free(a);
    }
    mData.clear();
  }

  bool Run() override {
    for (size_t i = 0; i < mObjCount; i++) {
      void* cell = malloc(mObjSize);
      MOZ_ASSERT(cell);
      mData.push_back(cell);
    }

    return true;
  }
};

MOZ_GTEST_BENCH_N_C(JemallocBench, TestAlloc16, 20,
                    JETestAllocation(16, 1'000'000));

MOZ_GTEST_BENCH_N_C(JemallocBench, TestAlloc256, 20,
                    JETestAllocation(256, 1'000'000));

MOZ_GTEST_BENCH_N_C(JemallocBench, TestAlloc4096, 20,
                    JETestAllocation(4096, 100'000));

// Test raw free() throughput for objects of a specific size.
class JETestFree : public AbstractTest {
 private:
  size_t mObjSize;
  size_t mObjCount;
  std::vector<void*> mData;

 public:
  JETestFree(size_t aObjSize, size_t aObjCount)
      : mObjSize(aObjSize), mObjCount(aObjCount) {}

  void Setup() override {
    mData.reserve(mObjCount);
    for (size_t i = 0; i < mObjCount; i++) {
      void* cell = malloc(mObjSize);
      MOZ_ASSERT(cell);
      mData.push_back(cell);
    }
  }
  void Teardown() override { mData.clear(); }

  bool Run() override {
    for (void* a : mData) {
      free(a);
    }

    return true;
  }
};

MOZ_GTEST_BENCH_N_C(JemallocBench, TestFree16, 20, JETestFree(16, 1'000'000));

MOZ_GTEST_BENCH_N_C(JemallocBench, TestFree256, 20, JETestFree(256, 1'000'000));

MOZ_GTEST_BENCH_N_C(JemallocBench, TestFree4096, 20, JETestFree(4096, 50'000));

// Test a random pattern of allocation and free.
class JETestAllocFree : public AbstractTest {
 private:
  size_t mMaxObjCount;
  size_t mNumOps;
  std::ranlux24_base mRand;
  std::uniform_int_distribution<std::ranlux24_base::result_type> mIndexDist;
  std::uniform_int_distribution<std::ranlux24_base::result_type> mSizeDist;
  std::vector<void*> mData;

 public:
  JETestAllocFree(size_t aMinObjSize, size_t aMaxObjSize, size_t aMaxObjCount,
                  size_t aNumOps)
      : mMaxObjCount(aMaxObjCount),
        mNumOps(aNumOps),
        mIndexDist(0, aMaxObjCount - 1),
        mSizeDist(aMinObjSize, aMaxObjSize) {}

  void Setup() override { mData.reserve(mMaxObjCount); }

  void Teardown() override {
    // The test frees the data.
    MOZ_ASSERT(mData.size() == 0);
  }

  bool Run() override {
    for (size_t i = 0; i < mNumOps; i++) {
      // Generate both the decision to malloc() or free() and for free()
      // which item to remove.  This is done by generating a random index,
      // if the index is a valid index it should be freed, if it is not
      // then allocate.  This also biases the working set to be half of
      // the maximum.
      size_t index = mIndexDist(mRand);

      if (index < mData.size()) {
        free(mData[index]);
        mData[index] = mData.back();
        mData.pop_back();
      } else {
        void* cell = malloc(mSizeDist(mRand));
        MOZ_ASSERT(cell);
        mData.push_back(cell);
      }
    }
    for (void* a : mData) {
      free(a);
    }
    mData.clear();

    return true;
  }
};

MOZ_GTEST_BENCH_N_C(JemallocBench, TestAllocFree, 1,
                    JETestAllocFree(16, 256, 500'000, 20'000'000));

// Test a number of threads independently allocating and freeing randomly.
class JETestAllocFreeThreads : public AbstractTest {
 private:
  bool mThreadLocalArena;
  std::vector<JETestAllocFree> mThreads;

 public:
  JETestAllocFreeThreads(size_t aMinObjSize, size_t aMaxObjSize,
                         size_t aMaxObjCount, size_t aNumOps,
                         unsigned aNumThreads, bool aThreadLocalArena)
      : mThreadLocalArena(aThreadLocalArena) {
    mThreads.reserve(aNumThreads);
    for (unsigned i = 0; i < aNumThreads; i++) {
      mThreads.emplace_back(
          JETestAllocFree(aMinObjSize, aMaxObjSize, aMaxObjCount, aNumOps));
    }
  }

  // Disable this test until mozjemalloc can release thread local arenas.
  bool TestAvailable() override { return false; }

  void Setup() override {
    for (auto& t : mThreads) {
      t.Setup();
    }
  }

  void Teardown() override {
    for (auto& t : mThreads) {
      t.Teardown();
    }
  }

  bool Run() override {
    std::vector<std::thread> threads;
    bool tla = mThreadLocalArena;

    for (auto& t : mThreads) {
      threads.push_back(std::thread([&t, tla] {
        jemalloc_thread_local_arena(tla);
        t.Run();
      }));
    }

    for (auto& t : threads) {
      t.join();
    }

    return true;
  }
};

MOZ_GTEST_BENCH_N_C(JemallocBench, TestAllocFreeThreads, 1,
                    JETestAllocFreeThreads(16, 256, 500'000, 20'000'000, 4,
                                           false));
MOZ_GTEST_BENCH_N_C(JemallocBench, TestAllocFreeThreadsLocalArena, 1,
                    JETestAllocFreeThreads(16, 256, 500'000, 20'000'000, 4,
                                           true));

// TODO Tests to add:
//  * Allocating on one thread and freeing on another.
//  ** Variation, producer and consumer do/don't switch roles.
//  ** Blocks of various sizes.
//  * a logalloc-replay like workload.
