/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_LayoutShiftTracker_h
#define mozilla_LayoutShiftTracker_h

#include "mozilla/Maybe.h"
#include "mozilla/TimeStamp.h"
#include "nsHashKeys.h"
#include "nsPoint.h"
#include "nsRect.h"
#include "nsTHashMap.h"
#include "nsTHashSet.h"

class nsIFrame;
class nsPresContext;

namespace mozilla {

namespace dom {
class PerformanceMainThread;
}  // namespace dom

/**
 * Implements the layout side of the Layout Instability API
 * (https://wicg.github.io/layout-instability/).
 *
 * Frames store their rect from before their first rect change since the last
 * rendering update here (see nsIFrame::RecordLayoutShiftOldRect). In the
 * ReportLayoutShift rendering phase, Report() compares those to the current
 * geometry, computes the layout shift score and queues a LayoutShift entry.
 *
 * Owned by the PresShell, created on demand.
 */
class LayoutShiftTracker final {
 public:
  explicit LayoutShiftTracker(nsPresContext* aPresContext);
  ~LayoutShiftTracker();

  /**
   * Returns the tracker for aPresContext's document, creating it if needed,
   * or nullptr if layout shifts aren't tracked in that document.
   */
  static LayoutShiftTracker* Get(nsPresContext* aPresContext);

  /**
   * Like Get(), but nullptr if frames that move now can't have been rendered
   * at their old position.
   */
  static LayoutShiftTracker* GetForRecording(nsPresContext* aPresContext);

  /**
   * Stores aOldRect, aFrame's rect before its current change, unless a rect
   * was already stored for aFrame since the last report, or aFrame was first
   * laid out since then.
   */
  void Record(nsIFrame* aFrame, const nsRect& aOldRect);
  void RecordClip(nsIFrame* aFrame);
  bool HasRecord(nsIFrame* aFrame) const {
    return !mRecords.IsEmpty() && mRecords.Contains(aFrame);
  }

  /**
   * Called when aFrame is laid out for the first time. Until the next report,
   * it hasn't been rendered, so its moves aren't shifts.
   */
  static void NoteFirstReflow(nsIFrame* aFrame);

  /**
   * Records visibility or opacity before its first change since the last
   * report. aFrame must have a stored rect.
   */
  void NoteVisibilityChange(nsIFrame* aFrame, bool aWasHidden);

  /**
   * Drops what we store for aFrame, if anything. Must be called when a frame is
   * destroyed.
   */
  void Forget(nsIFrame* aFrame) {
    ForgetGeometry(aFrame);
    mUnrendered.Remove(aFrame);
  }

  /**
   * Drops aFrame's stored rect, which is relative to its parent, if any. Must
   * be called when a frame is reparented.
   */
  void ForgetGeometry(nsIFrame* aFrame) {
    if (IsEmpty()) {
      return;
    }
    mRecords.Remove(aFrame);
    mOldClips.Remove(aFrame);
  }

  /**
   * Notifies us that scroll anchoring moved aScrolledFrame (the scrolled frame
   * of a scroll container) by aAdjustment, so that the content moves that the
   * adjustment compensated are not considered shifts.
   */
  void AddScrollAnchorAdjustment(nsIFrame* aScrolledFrame,
                                 const nsPoint& aAdjustment);

  /**
   * Computes the layout shift since the last report, queues a LayoutShift
   * performance entry if needed, and clears all stored rects.
   */
  void Report();

  struct OldGeometry {
    // The frame's rect (relative to its parent) before it changed.
    nsRect mOldRect;
    // For scrolled frames, the part of the position change made by scroll
    // anchoring.
    nsPoint mAnchorAdjustment;
    // Whether the frame was hidden by visibility or opacity before.
    Maybe<bool> mWasHidden = Nothing();
  };

 private:
  bool IsEmpty() const { return mRecords.IsEmpty() && mUnrendered.IsEmpty(); }
  void ScheduleReport();

  void ClearRecords();

  // Owned by the PresShell that owns us.
  nsPresContext* const mPresContext;
  nsTHashMap<nsPtrHashKey<nsIFrame>, OldGeometry> mRecords;
  // Snapshots for clipping frames only; their lifetime follows mRecords.
  nsTHashMap<nsPtrHashKey<nsIFrame>, Maybe<nsRect>> mOldClips;
  // Frames first laid out since the last report.
  nsTHashSet<nsPtrHashKey<nsIFrame>> mUnrendered;
};

}  // namespace mozilla

#endif  // mozilla_LayoutShiftTracker_h
