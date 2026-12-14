/* -*- Mode: C++; tab-width: 2; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_a11y_BatchedPerfMetrics_h_
#define mozilla_a11y_BatchedPerfMetrics_h_

#include <cstddef>

#include "mozilla/Attributes.h"
#include "mozilla/PerfStats.h"
#include "mozilla/TimeStamp.h"
#include "nsTArray.h"

namespace mozilla::a11y {

/**
 * The accessibility PerfStats metrics that are also reported to Glean, with
 * the name of the matching metric in accessible/metrics.yaml.
 */

/**
 * Metrics that run once, for example once per document or once per service
 * start.
 */
#define GLEAN_PERFSTATS_SINGLE_METRIC_MAP(MACRO)      \
  MACRO(A11Y_DoInitialUpdate, perf_do_initial_update) \
  MACRO(A11Y_AccessibilityServiceInit, perf_accessibility_service_init)

/**
 * These metrics are in hot paths that run many times across the course of a
 * document's lifecycle. Instead of logging each metric's individual duration,
 * we sum the metric's durations across the doc's lifecycle and record that
 * value.
 */
#define GLEAN_PERFSTATS_ACCUMULATED_METRIC_MAP(MACRO)                    \
  MACRO(A11Y_ProcessQueuedCacheUpdate, perf_process_queued_cache_update) \
  MACRO(A11Y_SendCache, perf_send_cache)                                 \
  MACRO(A11Y_RecvCache, perf_recv_cache)

namespace detail {

/**
 * Indexes the metrics above. The accumulated metrics come first, so that
 * they also index the durations array.
 */
enum MetricIndex : size_t {
#define METRIC_INDEX(perfStatsMetric, gleanMetric) perfStatsMetric,
  GLEAN_PERFSTATS_ACCUMULATED_METRIC_MAP(METRIC_INDEX) kAccumulatedMetricCount,
  GLEAN_PERFSTATS_SINGLE_METRIC_MAP(METRIC_INDEX)
#undef METRIC_INDEX
      kMetricCount
};

/**
 * Returns the index that corresponds to the given aMetric in the map above,
 * if it exists. Otherwise, return kMetricCount.
 */
constexpr MetricIndex ToMetricIndex(PerfStats::Metric aMetric) {
#define GET_METRIC_INDEX(perfStatsMetric, gleanMetric) \
  if (aMetric == PerfStats::Metric::perfStatsMetric) { \
    return MetricIndex::perfStatsMetric;               \
  }
  GLEAN_PERFSTATS_ACCUMULATED_METRIC_MAP(GET_METRIC_INDEX)
  GLEAN_PERFSTATS_SINGLE_METRIC_MAP(GET_METRIC_INDEX)
#undef GET_METRIC_INDEX
  return kMetricCount;
}

/**
 * Hands the computed aDuration to Glean, indicating which mapped Glean metric
 * the duration should be logged to via aIndex. This happens on an idle task,
 * the write may not complete immediately.
 */
void SubmitMetricWhenIdle(MetricIndex aIndex, TimeDuration aDuration);

}  // namespace detail

/**
 * Computes a duration that corresponds to the lifetime of this metric. The
 * duration is recorded in both PerfStats and Glean, albeit at different
 * times; The PerfStats write happens when this metric goes out of scope, but
 * the Glean write may take longer since it is submitted via idle task.
 */
template <PerfStats::Metric N>
class MOZ_RAII AutoSingleBatchedMetric final {
 public:
  AutoSingleBatchedMetric() : mStart(TimeStamp::Now()) {}

  ~AutoSingleBatchedMetric() {
    // Figure out which Glean metric corresponds to this PerfStat
    constexpr detail::MetricIndex index = detail::ToMetricIndex(N);
    static_assert(
        index > detail::kAccumulatedMetricCount && index < detail::kMetricCount,
        "Can't find corresponding Glean metric for this PerfStat. "
        "Is it in GLEAN_PERFSTATS_SINGLE_METRIC_MAP?");
    TimeDuration duration = TimeStamp::Now() - mStart;
    // Record to our PerfStat now, and dispatch to Glean for recording "soon"
    PerfStats::RecordMeasurement(N, duration);
    detail::SubmitMetricWhenIdle(index, duration);
  }

  /**
   * Disallow copy, this is RAII so we should only ever have one instance.
   */
  AutoSingleBatchedMetric(const AutoSingleBatchedMetric&) = delete;
  AutoSingleBatchedMetric& operator=(const AutoSingleBatchedMetric&) = delete;

 private:
  TimeStamp mStart;
};

/**
 * Gives each non-zero duration in aTotals, which is indexed by MetricIndex, to
 * its Glean metric from an idle task.
 */
void SubmitAccumulatedMetrics(nsTArray<TimeDuration>&& aTotals);

/**
 * Same as AutoSingleBatchedMetric above, but accumulates the duration for
 * this metric into the given nsTArray.
 */
template <PerfStats::Metric N>
class MOZ_RAII AutoAccumulatedBatchedMetric final {
 public:
  explicit AutoAccumulatedBatchedMetric(nsTArray<TimeDuration>* aDurationList)
      : mDurationList(aDurationList) {
    if (mDurationList ||
        (PerfStats::GetCollectionMask() &
         (PerfStats::MetricMask(1) << static_cast<PerfStats::MetricMask>(N)))) {
      mStart = TimeStamp::Now();
    }
  }

  ~AutoAccumulatedBatchedMetric() {
    constexpr detail::MetricIndex index = detail::ToMetricIndex(N);
    static_assert(index < detail::kAccumulatedMetricCount,
                  "No accumulated metric found. "
                  "Is it in GLEAN_PERFSTATS_ACCUMULATED_METRIC_MAP?");
    if (mStart.IsNull()) {
      return;
    }
    TimeDuration duration = TimeStamp::Now() - mStart;
    PerfStats::RecordMeasurement(N, duration);
    if (mDurationList && !duration.IsZero()) {
      if (mDurationList->IsEmpty()) {
        // If we haven't recorded anything yet, set the array size
        mDurationList->SetLength(detail::kAccumulatedMetricCount);
      }
      (*mDurationList)[index] += duration;
    }
  }

  /**
   * As above, disallow copy, this is RAII so we should only ever have one
   * instance.
   */
  AutoAccumulatedBatchedMetric(const AutoAccumulatedBatchedMetric&) = delete;
  AutoAccumulatedBatchedMetric& operator=(const AutoAccumulatedBatchedMetric&) =
      delete;

 private:
  nsTArray<TimeDuration>* const mDurationList;
  TimeStamp mStart;
};

}  // namespace mozilla::a11y

#endif
