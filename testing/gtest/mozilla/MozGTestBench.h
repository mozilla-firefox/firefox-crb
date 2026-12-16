/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef GTEST_MOZGTESTBENCH_H
#define GTEST_MOZGTESTBENCH_H

#include <functional>

namespace mozilla {

class AbstractTest {
 public:
  virtual ~AbstractTest() = default;

  // Override TestAvailable() to return false if certain runtime properties
  // are unavailable for testing, eg: a certain SIMD path is unavailable on
  // the current host.  This is separate from Setup() due to implementation
  // details and historical tests.
  virtual bool TestAvailable() { return true; }

  // Prepare to run a test, this doesn't use the constructor/destructor
  // because the same object is used for multiple iterations.  Setup and
  // Teardown are called each iteration.
  virtual void Setup() {}
  virtual void Teardown() {}

  // The timed part of the test.
  virtual bool Run() = 0;
};

// aIterationMultiplier scales how many times aTest is run, relative to the
// default number of iterations or to MOZ_GTEST_NUM_ITERATIONS when that is
// set. Use it for a benchmark cheap enough that extra replicates are worth
// the time they cost.
void GTestBench(const char* aSuite, const char* aName,
                const std::function<void()>& aTest,
                unsigned aIterationMultiplier = 1);

// aTest may return false to abort the performance test. This is useful when
// testing runtime specific properties, such as whether a certain SIMD path is
// available on the current host.
void GTestBench(const char* aSuite, const char* aName,
                const std::function<bool()>& aTest,
                unsigned aIterationMultiplier = 1);

// Passing an AbstractTest object means that setup and teardown can be run
// per iteration and not part of the timing.
void GTestBench(const char* aSuite, const char* aName, AbstractTest& aTest,
                unsigned aIterationMultiplier = 1);

}  // namespace mozilla

#define MOZ_GTEST_BENCH_N(suite, test, multiplier, lambdaOrFunc)    \
  TEST(suite, test)                                                 \
  {                                                                 \
    mozilla::GTestBench(#suite, #test, std::function(lambdaOrFunc), \
                        (multiplier));                              \
  }

#define MOZ_GTEST_BENCH_N_F(suite, test, multiplier, lambdaOrFunc)  \
  TEST_F(suite, test) {                                             \
    mozilla::GTestBench(#suite, #test, std::function(lambdaOrFunc), \
                        (multiplier));                              \
  }

#define MOZ_GTEST_BENCH_N_C(suite, test, multiplier, obj) \
  TEST(suite, test)                                       \
  {                                                       \
    auto o = (obj);                                       \
    mozilla::GTestBench(#suite, #test, o, (multiplier));  \
  }

#define MOZ_GTEST_BENCH(suite, test, lambdaOrFunc) \
  MOZ_GTEST_BENCH_N(suite, test, 1, lambdaOrFunc)

#define MOZ_GTEST_BENCH_F(suite, test, lambdaOrFunc) \
  MOZ_GTEST_BENCH_N_F(suite, test, 1, lambdaOrFunc)

#define MOZ_GTEST_BENCH_C(suite, test, obj) \
  MOZ_GTEST_BENCH_N_C(suite, test, 1, obj)

#endif  // GTEST_MOZGTESTBENCH_H
