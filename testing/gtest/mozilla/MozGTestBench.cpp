/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "MozGTestBench.h"
#include "mozilla/TimeStamp.h"
#include <stdio.h>
#include <string>
#include <vector>

#define MOZ_GTEST_BENCH_FRAMEWORK "platform_microbench"
#define MOZ_GTEST_NUM_ITERATIONS 5

namespace mozilla {

static void GTestBenchInternal(const char* aSuite, const char* aName,
                               AbstractTest& aTest,
                               unsigned aIterationMultiplier) {
  if (!aTest.TestAvailable()) {
    return;
  }

#if defined(DEBUG) || defined(MOZ_ASAN)
  // Run the test to make sure that it doesn't fail but don't log
  // any measurements since it's not an optimized build.
  aTest.Setup();
  aTest.Run();
  aTest.Teardown();
#else
  bool shouldAlert = bool(getenv("PERFHERDER_ALERTING_ENABLED"));
  std::vector<int> durations;

  int iterations;
  if (!getenv("MOZ_GTEST_NUM_ITERATIONS") ||
      (iterations = atoi(getenv("MOZ_GTEST_NUM_ITERATIONS"))) == 0)
    iterations = MOZ_GTEST_NUM_ITERATIONS;

  // Guard against a zero multiplier, which would leave us with nothing to
  // report at all.
  if (aIterationMultiplier > 1) {
    iterations *= aIterationMultiplier;
  }

  for (int i = 0; i < iterations; i++) {
    aTest.Setup();

    mozilla::TimeStamp start = TimeStamp::Now();
    bool result = aTest.Run();
    if (result) {
      // Record the time for successful iterations only.
      durations.push_back((TimeStamp::Now() - start).ToMicroseconds());
    }

    aTest.Teardown();
    if (!result) {
      // Abort the test, note that the results won't be printed at all.
      return;
    }
  }

  // Format the replicates string.
  std::string replicatesStr = "[" + std::to_string(durations[0]);
  for (auto duration : durations) {
    replicatesStr += "," + std::to_string(duration);
  }
  replicatesStr += "]";

  // median is at index floor(i/2) if number of replicates is odd,
  // (i/2-1) if even
  std::sort(durations.begin(), durations.end());
  int medianIndex = (iterations / 2) + ((iterations % 2 == 0) ? (-1) : 0);

  // Print the result for each test. Let perfherder aggregate for us
  printf(
      "PERFHERDER_DATA: {\"framework\": {\"name\": \"%s\"}, "
      "\"suites\": [{\"name\": \"%s\", \"subtests\": "
      "[{\"name\": \"%s\", \"value\": %i, \"replicates\": %s, "
      "\"lowerIsBetter\": true, \"shouldAlert\": %s}]"
      "}]}\n",
      MOZ_GTEST_BENCH_FRAMEWORK, aSuite, aName, durations[medianIndex],
      replicatesStr.c_str(), shouldAlert ? "true" : "false");
#endif
}

namespace {
class WrapVoidFn final : public AbstractTest {
 private:
  const std::function<void()>& mFunc;

 public:
  explicit WrapVoidFn(const std::function<void()>& aFunc) : mFunc(aFunc) {}

  bool Run() override {
    mFunc();
    return true;
  }
};
}  // namespace

void GTestBench(const char* aSuite, const char* aName,
                const std::function<void()>& aTest,
                unsigned aIterationMultiplier) {
  WrapVoidFn test(aTest);
  GTestBenchInternal(aSuite, aName, test, aIterationMultiplier);
}

namespace {

class WrapBoolFn final : public AbstractTest {
 private:
  const std::function<bool()>& mFunc;

 public:
  explicit WrapBoolFn(const std::function<bool()>& aFunc) : mFunc(aFunc) {}

  bool TestAvailable() override {
#if defined(DEBUG) || defined(MOZ_ASAN)
    // Asan and debug builds should only run the test once, so don't test if
    // it's available.
    return true;
#else
    // This has the side-effect of running the test one extra time, but it's
    // better than putting this check inside Setup() where it would run an
    // extra time on each iteration.
    return mFunc();
#endif
  }

  bool Run() override { return mFunc(); }
};

}  // namespace

void GTestBench(const char* aSuite, const char* aName,
                const std::function<bool()>& aTest,
                unsigned aIterationMultiplier) {
  WrapBoolFn test(aTest);
  GTestBenchInternal(aSuite, aName, test, aIterationMultiplier);
}

void GTestBench(const char* aSuite, const char* aName, AbstractTest& aTest,
                unsigned aIterationMultiplier) {
  GTestBenchInternal(aSuite, aName, aTest, aIterationMultiplier);
}

}  // namespace mozilla
