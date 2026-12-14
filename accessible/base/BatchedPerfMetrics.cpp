/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "BatchedPerfMetrics.h"

#include <utility>

#include "mozilla/AppShutdown.h"
#include "mozilla/glean/AccessibleMetrics.h"
#include "nsThreadUtils.h"

namespace mozilla::a11y {

/**
 * The longest time a submission waits for the main thread to become idle.
 */
static constexpr uint32_t kSubmitIdleTimeoutMs = 5000;

template <typename Function>
static void SubmitWhenIdle(Function aSubmit) {
  // If we're shutting down, an idle task may never run, so run now.
  if (AppShutdown::IsShutdownImpending()) {
    aSubmit();
    return;
  }
  // Dispatch this task to a thread with instructions to run on idle.
  nsCOMPtr<nsIRunnable> runnable =
      NS_NewRunnableFunction("a11y::SubmitMetric", std::move(aSubmit));
  nsresult rv = NS_DispatchToCurrentThreadQueue(
      do_AddRef(runnable), kSubmitIdleTimeoutMs, EventQueuePriority::Idle);
  // If that doesn't work, just run now.
  if (NS_FAILED(rv)) {
    runnable->Run();
  }
}

static void Accumulate(detail::MetricIndex aIndex, TimeDuration aDuration) {
  switch (aIndex) {
#define DO_GLEAN_ACCUMULATION(perfStatsMetric, gleanMetric)    \
  case detail::perfStatsMetric:                                \
    glean::a11y::gleanMetric.AccumulateRawDuration(aDuration); \
    return;
    GLEAN_PERFSTATS_ACCUMULATED_METRIC_MAP(DO_GLEAN_ACCUMULATION)
    GLEAN_PERFSTATS_SINGLE_METRIC_MAP(DO_GLEAN_ACCUMULATION)
#undef DO_GLEAN_ACCUMULATION
    case detail::kAccumulatedMetricCount:
    case detail::kMetricCount:
      break;
  }
  MOZ_ASSERT_UNREACHABLE("No metric to accumulate!");
}

void detail::SubmitMetricWhenIdle(MetricIndex aIndex, TimeDuration aDuration) {
  SubmitWhenIdle([aIndex, aDuration]() { Accumulate(aIndex, aDuration); });
}

void SubmitAccumulatedMetrics(nsTArray<TimeDuration>&& aTotals) {
  if (aTotals.IsEmpty()) {
    return;
  }
  SubmitWhenIdle([totals = std::move(aTotals)]() {
    for (size_t i = 0; i < totals.Length(); ++i) {
      if (!totals[i].IsZero()) {
        Accumulate(static_cast<detail::MetricIndex>(i), totals[i]);
      }
    }
  });
}

}  // namespace mozilla::a11y
