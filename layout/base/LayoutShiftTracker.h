/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_LayoutShiftTracker_h
#define mozilla_LayoutShiftTracker_h

#include <memory>

#include "mozilla/Attributes.h"
#include "mozilla/Maybe.h"
#include "mozilla/TimeStamp.h"
#include "nsCOMPtr.h"
#include "nsHashKeys.h"
#include "nsPoint.h"
#include "nsRect.h"
#include "nsTArray.h"
#include "nsTHashMap.h"
#include "nsTHashSet.h"

class nsIFrame;
class nsITimer;
class nsPresContext;

namespace mozilla {

namespace dom {
class Element;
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
 * Frames moved by nsBlockFrame sliding lines, which is usually most of what
 * moves when content is inserted into a long block, are tracked per block
 * instead, as a list of frames that all moved by the same amount (see
 * AutoLineSlide).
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
  void Forget(nsIFrame* aFrame);

  /**
   * Drops aFrame's stored rect, which is relative to its parent, if any, and
   * takes it out of its block's slide, if any. Must be called when a frame is
   * reparented.
   */
  void ForgetGeometry(nsIFrame* aFrame);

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

  /**
   * Input notifications, used to compute LayoutShift.hadRecentInput.
   * Key presses and mouse button presses are excluding inputs right away.
   * Layout shifts that happen while a pointer is down are held back until the
   * pointer is released, when they are reported as having had recent input at
   * the release, or the interaction is canceled, e.g. because it became a
   * scroll, when they are reported as they were.
   */
  void NotifyExcludingInput(const TimeStamp& aTime);
  void NotifyPointerDown();
  void NotifyPointerUp(const TimeStamp& aTime);
  void NotifyPointerCanceled();

  /**
   * Called when a form control is about to dispatch a trusted change event,
   * which is an excluding input for its document.
   */
  static void NotifyChangeEvent(dom::Element* aTarget);

  /**
   * Line slides. While an AutoLineSlide for a block is alive, call WillMove()
   * for each child of the block that is about to be moved by its delta.
   *
   * aPass identifies a loop over the lines of the block that moves each line
   * at most once. It starts as 0 and is set by the first AutoLineSlide using
   * it. Within one pass, a frame can't already have been slid, so that isn't
   * checked for each frame.
   */
  class MOZ_RAII AutoLineSlide final {
   public:
    AutoLineSlide(nsIFrame* aBlock, const nsPoint& aDelta, uint32_t& aPass);
    ~AutoLineSlide() {
      if (mTracker) {
        mTracker->mSliding = false;
      }
    }
    void WillMove(nsIFrame* aFrame) {
      if (mTracker) {
        mTracker->WillSlideFrame(mBlock, aFrame, mDelta, mPass);
      }
    }

   private:
    LayoutShiftTracker* mTracker = nullptr;
    nsIFrame* mBlock = nullptr;
    nsPoint mDelta;
    uint32_t mPass = 0;
  };

  struct OldGeometry {
    // The frame's rect (relative to its parent) before it changed.
    nsRect mOldRect;
    // For scrolled frames, the part of the position change made by scroll
    // anchoring.
    nsPoint mAnchorAdjustment;
    // Whether the frame was hidden by visibility or opacity before.
    Maybe<bool> mWasHidden = Nothing();
  };

  // Children of mBlock that all moved by mDelta through line slides since the
  // last report. Some may also have their own record (when they moved again
  // later), which takes precedence.
  struct BlockSlide {
    BlockSlide(nsIFrame* aBlock, const nsPoint& aDelta, uint32_t aPass)
        : mBlock(aBlock), mDelta(aDelta), mPass(aPass) {}

    bool Contains(nsIFrame* aFrame) const;
    void Append(nsIFrame* aFrame);

    nsIFrame* mBlock;
    nsPoint mDelta;
    nsTArray<nsIFrame*> mFrames;
    // The pass (see AutoLineSlide) that started the list, and whether others
    // added to it since.
    uint32_t mPass;
    bool mMultiPass = false;
    // Built from mFrames when needed, to answer Contains().
    mutable std::unique_ptr<nsTHashSet<nsPtrHashKey<nsIFrame>>> mFrameSet;
  };

  static const BlockSlide* FindBlockSlide(const nsTArray<BlockSlide>& aSlides,
                                          const nsIFrame* aBlock);

 private:
  bool IsEmpty() const {
    return mRecords.IsEmpty() && mUnrendered.IsEmpty() &&
           mBlockSlides.IsEmpty();
  }
  void ScheduleReport();

  // The slide that moved aFrame, if any.
  BlockSlide* FindSlideOf(nsIFrame* aFrame);
  // Stores aOldRect for aFrame, which has no record yet.
  void AddRecord(nsIFrame* aFrame, const nsRect& aOldRect);
  void WillSlideFrame(nsIFrame* aBlock, nsIFrame* aFrame, const nsPoint& aDelta,
                      uint32_t aPass);
  // Gives aFrame, which aSlide moved, its own record.
  void MaterializeSlidFrame(nsIFrame* aFrame, const BlockSlide& aSlide);
  // Gives the frames of aSlide other than aExcept their own records and drops
  // aSlide.
  void DissolveSlide(BlockSlide* aSlide, nsIFrame* aExcept);
  BlockSlide* FindBlockSlide(const nsIFrame* aBlock);

  // Releases the shifts held back while a pointer was down.
  void EndPendingPointerInteraction(const Maybe<TimeStamp>& aExcludingInput);

  void ClearRecords();

  // Owned by the PresShell that owns us.
  nsPresContext* const mPresContext;
  nsTHashMap<nsPtrHashKey<nsIFrame>, OldGeometry> mRecords;
  // Snapshots for clipping frames only; their lifetime follows mRecords.
  nsTHashMap<nsPtrHashKey<nsIFrame>, Maybe<nsRect>> mOldClips;
  // Frames first laid out since the last report.
  nsTHashSet<nsPtrHashKey<nsIFrame>> mUnrendered;
  nsTArray<BlockSlide> mBlockSlides;
  uint32_t mLastSlidePass = 0;
  // Whether an AutoLineSlide is moving frames. AutoLineSlide only lives
  // around the loop that moves the children of one line, so every move of a
  // slid frame while this is set is that slide's own.
  bool mSliding = false;

  TimeStamp mLastExcludingInput;
  // Shifts are held back while this is nonzero.
  uint32_t mPointersDown = 0;
  // Stops holding back shifts if the pointer interaction doesn't end.
  nsCOMPtr<nsITimer> mPendingPointerTimer;
};

}  // namespace mozilla

#endif  // mozilla_LayoutShiftTracker_h
