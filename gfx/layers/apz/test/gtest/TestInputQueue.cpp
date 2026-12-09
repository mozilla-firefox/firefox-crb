/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <memory>

#include "APZCBasicTester.h"
#include "APZCTreeManagerTester.h"
#include "APZTestCommon.h"
#include "InputUtils.h"

// Test of scenario described in bug 1269067 - that a continuing mouse drag
// doesn't interrupt a wheel scrolling animation
TEST_F(APZCBasicTester, WheelInterruptedByMouseDrag) {
  // Needed because the test uses SmoothWheel()
  SCOPED_GFX_PREF_BOOL("general.smoothScroll", true);

  // SmoothWheel() takes a delta denominated in lines, so the line scroll
  // amount is what determines how far a one-line wheel event scrolls.
  apzc->GetScrollMetadata().SetLineScrollAmount({5, 10});

  // First start the mouse drag
  uint64_t dragBlockId =
      MouseDown(apzc, ScreenIntPoint(5, 5), mcc->Time()).mInputBlockId;
  uint64_t tmpBlockId =
      MouseMove(apzc, ScreenIntPoint(6, 6), mcc->Time()).mInputBlockId;
  EXPECT_EQ(dragBlockId, tmpBlockId);

  // Insert the wheel event, check that it has a new block id
  uint64_t wheelBlockId =
      SmoothWheel(apzc, ScreenIntPoint(6, 6), ScreenPoint(0, 1), mcc->Time())
          .mInputBlockId;
  EXPECT_NE(dragBlockId, wheelBlockId);

  // Continue the drag, check that the block id is the same as before
  tmpBlockId = MouseMove(apzc, ScreenIntPoint(7, 5), mcc->Time()).mInputBlockId;
  EXPECT_EQ(dragBlockId, tmpBlockId);

  // Finish the wheel animation
  apzc->AdvanceAnimationsUntilEnd();

  // Check that it scrolled
  ParentLayerPoint scroll = apzc->GetCurrentAsyncScrollOffset(
      AsyncPanZoomController::eForEventHandling);
  EXPECT_EQ(scroll.x, 0);
  EXPECT_EQ(scroll.y, 10);  // We scrolled 1 "line" or 10 pixels
}

// Test of the scenario in bug 1894228, where the touchpad generates a
// mixture of wheel events with horizontal and vertical deltas, and if the
// content is only scrollable in the vertical direction, then an input
// block starting with a wheel event with a horizontal can prevent the
// entire input block from causing any scrolling.
TEST_F(APZCBasicTester, HorizontalDeltaInterferesWithVerticalScrolling) {
  // Only vertically scrollable
  FrameMetrics fm;
  fm.SetCompositionBounds(ParentLayerRect(0, 0, 100, 100));
  fm.SetScrollableRect(CSSRect(0, 0, 100, 1000));
  fm.SetIsRootContent(true);
  apzc->SetFrameMetrics(fm);

  // Configure the APZC to wait for main-thread confirmations before
  // processing events. (This is needed to trigger the buggy codepath.)
  MakeApzcWaitForMainThread();

  // Send a wheel event with a horizontal delta.
  ScreenIntPoint cursorLocation(50, 50);
  uint64_t wheelBlockId1 =
      Wheel(apzc, cursorLocation, ScreenIntPoint(-10, 0), mcc->Time())
          .mInputBlockId;

  // Send a wheel event with a vertical delta.
  uint64_t wheelBlockId2 =
      Wheel(apzc, cursorLocation, ScreenIntPoint(0, 10), mcc->Time())
          .mInputBlockId;

  // Since the wheel block's target APZC has not been confirmed yet, the second
  // event will go into the same block as the first.
  EXPECT_EQ(wheelBlockId1, wheelBlockId2);

  // Confirm the input block.
  apzc->ContentReceivedInputBlock(wheelBlockId1, false);
  apzc->ConfirmTarget(wheelBlockId1);

  // We should have scrolled vertically.
  EXPECT_EQ(ParentLayerPoint(0, 10),
            apzc->GetCurrentAsyncScrollOffset(
                AsyncPanZoomController::eForEventHandling));
}

class APZCInputQueueTesterMock : public APZCTreeManagerTester {
 public:
  APZCInputQueueTesterMock() { CreateMockHitTester(); }

 protected:
  void SetUp() override {
    APZCTreeManagerTester::SetUp();
    CreateSimpleScrollingLayer();
    registration =
        std::make_unique<ScopedLayerTreeRegistration>(LayersId{0}, mcc);
    UpdateHitTestingTree();
    apzc = ApzcOf(root);
  }

  void TearDown() override {
    registration = nullptr;
    APZCTreeManagerTester::TearDown();
  }

  APZEventResult WheelWithListener(const ScreenIntPoint& aPoint) {
    QueueMockHitResult(START_SCROLL_ID, DispatchToContent());
    return Wheel(manager, aPoint, ScreenPoint(0, 10), mcc->Time());
  }

  APZEventResult PanStartWithListener(const ScreenIntPoint& aPoint) {
    QueueMockHitResult(START_SCROLL_ID, DispatchToContent());
    return PanGesture(PanGestureInput::PANGESTURE_START, manager, aPoint,
                      ScreenPoint(0, 10), mcc->Time());
  }

  void ConfirmAndRespond(const APZEventResult& aResult, bool aPreventDefault) {
    manager->SetTargetAPZC(aResult.mInputBlockId, {aResult.mTargetGuid});
    manager->ContentReceivedInputBlock(aResult.mInputBlockId, aPreventDefault);
  }

  float ScrollY() { return apzc->GetFrameMetrics().GetVisualScrollOffset().y; }

  static gfx::CompositorHitTestInfo DispatchToContent() {
    return gfx::CompositorHitTestInfo{
        gfx::CompositorHitTestFlags::eVisibleToHitTest,
        gfx::CompositorHitTestFlags::eApzAwareListeners};
  }

  std::unique_ptr<ScopedLayerTreeRegistration> registration;
  RefPtr<TestAsyncPanZoomController> apzc;
};

TEST_F(APZCInputQueueTesterMock, ResponseBeforeTimeout) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult result = WheelWithListener(ScreenIntPoint(50, 50));
  EXPECT_EQ(ScrollY(), 0);
  mcc->AdvanceByMillis(50);
  ConfirmAndRespond(result, /*aPreventDefault=*/false);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, WheelKeepsWaitingPastTimeout) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult result = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);
  EXPECT_EQ(ScrollY(), 0);

  ConfirmAndRespond(result, /*aPreventDefault=*/false);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, WheelPreventDefaultAfterTimeout) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult result = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);
  ConfirmAndRespond(result, /*aPreventDefault=*/true);
  EXPECT_EQ(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, PanKeepsWaitingPastTimeout) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult result = PanStartWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);
  EXPECT_EQ(ScrollY(), 0);

  ConfirmAndRespond(result, /*aPreventDefault=*/false);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, MouseDownDropsStalledWheelBlock) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult wheel = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);
  EXPECT_EQ(ScrollY(), 0);

  QueueMockHitResult(START_SCROLL_ID);
  APZEventResult down = MouseDown(manager, ScreenIntPoint(50, 50), mcc->Time());
  EXPECT_NE(down.mInputBlockId, wheel.mInputBlockId);

  // The response for the dropped block must be discarded.
  ConfirmAndRespond(wheel, /*aPreventDefault=*/false);
  EXPECT_EQ(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, MouseDownBeforeTimeoutDropsAtTimeout) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult wheel = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(10);
  QueueMockHitResult(START_SCROLL_ID);
  MouseDown(manager, ScreenIntPoint(50, 50), mcc->Time());
  EXPECT_EQ(ScrollY(), 0);

  mcc->AdvanceByMillis(500);
  ConfirmAndRespond(wheel, /*aPreventDefault=*/false);
  EXPECT_EQ(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, TouchStartDropsStalledWheelBlock) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult wheel = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);

  QueueMockHitResult(START_SCROLL_ID);
  TouchDown(manager, ScreenIntPoint(50, 50), mcc->Time());

  ConfirmAndRespond(wheel, /*aPreventDefault=*/false);
  EXPECT_EQ(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, NonTargetedEventDoesNotDropStalledWheelBlock) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult wheel = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);

  PanStartWithListener(ScreenIntPoint(50, 50));
  EXPECT_EQ(ScrollY(), 0);

  ConfirmAndRespond(wheel, /*aPreventDefault=*/false);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, PrefDisabledTimesOutAsBefore) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", false);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  WheelWithListener(ScreenIntPoint(50, 50));
  EXPECT_EQ(ScrollY(), 0);
  mcc->AdvanceByMillis(500);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, TouchBlockStillTimesOut) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  QueueMockHitResult(START_SCROLL_ID, DispatchToContent());
  TouchDown(manager, ScreenIntPoint(50, 100), mcc->Time());
  mcc->AdvanceByMillis(10);
  QueueMockHitResult(START_SCROLL_ID, DispatchToContent());
  TouchMove(manager, ScreenIntPoint(50, 50), mcc->Time());
  EXPECT_EQ(ScrollY(), 0);

  mcc->AdvanceByMillis(500);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, HardTimeoutReleasesStalledWheelBlock) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);
  SCOPED_GFX_PREF_INT("apz.content_response_hard_timeout_ms", 2000);

  WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(1000);
  EXPECT_EQ(ScrollY(), 0);
  mcc->AdvanceByMillis(900);
  EXPECT_EQ(ScrollY(), 0);

  mcc->AdvanceByMillis(200);
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, HardTimeoutDiscardsLateResponse) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);
  SCOPED_GFX_PREF_INT("apz.content_response_hard_timeout_ms", 2000);

  APZEventResult wheel = WheelWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(2100);
  float scrolled = ScrollY();
  EXPECT_GT(scrolled, 0);

  ConfirmAndRespond(wheel, /*aPreventDefault=*/true);
  EXPECT_EQ(ScrollY(), scrolled);
}

TEST_F(APZCInputQueueTesterMock, PrefDisabledWhileStalledReleasesBlock) {
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);
  {
    SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
    WheelWithListener(ScreenIntPoint(50, 50));
    mcc->AdvanceByMillis(500);
    EXPECT_EQ(ScrollY(), 0);
  }

  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", false);
  QueueMockHitResult(START_SCROLL_ID);
  Wheel(manager, ScreenIntPoint(50, 50), ScreenPoint(0, 10), mcc->Time());
  EXPECT_GT(ScrollY(), 0);
}

TEST_F(APZCInputQueueTesterMock, MouseDownDropsStalledPanBlock) {
  SCOPED_GFX_PREF_BOOL("apz.content_response_wait_past_timeout", true);
  SCOPED_GFX_PREF_INT("apz.content_response_timeout", 100);

  APZEventResult pan = PanStartWithListener(ScreenIntPoint(50, 50));
  mcc->AdvanceByMillis(500);
  EXPECT_EQ(ScrollY(), 0);

  QueueMockHitResult(START_SCROLL_ID);
  MouseDown(manager, ScreenIntPoint(50, 50), mcc->Time());

  ConfirmAndRespond(pan, /*aPreventDefault=*/false);
  EXPECT_EQ(ScrollY(), 0);
}
