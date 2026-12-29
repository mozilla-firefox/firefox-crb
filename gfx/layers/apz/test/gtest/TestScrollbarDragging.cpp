/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "APZCTreeManagerTester.h"
#include "APZTestCommon.h"
#include "InputUtils.h"

class APZScrollbarDraggingTester : public APZCTreeManagerTester {
 public:
  APZScrollbarDraggingTester() { CreateMockHitTester(); }

 protected:
  UniquePtr<ScopedLayerTreeRegistration> registration;
  ViewID scrollId = START_SCROLL_ID;
  TestAsyncPanZoomController* apzc = nullptr;

  ParentLayerCoord ScrollY() const {
    return apzc
        ->GetCurrentAsyncScrollOffset(AsyncPanZoomController::eForEventHandling)
        .y;
  }

  void QueueHitOnVerticalScrollbar() {
    mMockHitTester->QueueScrollbarThumbHitResult(scrollId,
                                                 ScrollDirection::eVertical);
  }

  void CreateLayerTreeWithVerticalScrollbar() {
    // The first child is the scrollable node, the second child is the
    // scrollbar.
    const char* treeShape = "x(xx)";
    LayerIntRect layerVisibleRect[] = {LayerIntRect(0, 0, 100, 100),
                                       LayerIntRect(0, 0, 50, 100),
                                       LayerIntRect(50, 0, 50, 10)};
    CreateScrollData(treeShape, layerVisibleRect);
    SetScrollableFrameMetrics(layers[1], scrollId, CSSRect(0, 0, 50, 1000));
    registration =
        std::make_unique<ScopedLayerTreeRegistration>(LayersId{0}, mcc);
    layers[2]->SetScrollbarData(ScrollbarData::CreateForThumb(
        ScrollDirection::eVertical, 0.1, 0, 10, 10, true, 0, 100, scrollId));
    UpdateHitTestingTree();
    apzc = ApzcOf(layers[1]);
  }

  void StartDragAt(int aY) {
    QueueHitOnVerticalScrollbar();
    auto dragBlockId =
        MouseDown(manager, ScreenIntPoint(75, aY), mcc->Time()).mInputBlockId;
    manager->StartScrollbarDrag(apzc->GetGuid(),
                                AsyncDragMetrics(scrollId, 0, dragBlockId, aY,
                                                 ScrollDirection::eVertical));
  }

  void DragTo(int aY) {
    mcc->AdvanceByMillis(10);
    QueueHitOnVerticalScrollbar();
    MouseMove(manager, ScreenIntPoint(75, aY), mcc->Time());
  }

  void SetScrollableHeight(float aHeight) {
    ModifyFrameMetrics(layers[1], [=](ScrollMetadata&, FrameMetrics& aMetrics) {
      aMetrics.SetScrollableRect(CSSRect(0, 0, 50, aHeight));
    });
    UpdateHitTestingTree();
  }

  // Drags to y=45 and then grows the scrollable rect, so that the next mouse
  // move makes APZ ask for the pointer to follow the thumb.
  void DragThenGrowScrollableRect() {
    StartDragAt(5);
    for (int mouseY = 10; mouseY <= 45; mouseY += 5) {
      DragTo(mouseY);
    }
    SetScrollableHeight(2000);
  }
};

// Test that the scrollable rect shrinking during dragging does not result
// in scrolling out of bounds.
TEST_F(APZScrollbarDraggingTester, ScrollableRectShrinksDuringDragging) {
  // Explicitly enable scrollbar dragging. This allows the test to run on
  // Android as well.
  SCOPED_GFX_PREF_BOOL("apz.drag.enabled", true);

  CreateLayerTreeWithVerticalScrollbar();
  EXPECT_EQ(ScrollY(), 0);

  // Start a scrollbar drag at y=5.
  QueueHitOnVerticalScrollbar();
  auto dragBlockId =
      MouseDown(manager, ScreenIntPoint(75, 5), mcc->Time()).mInputBlockId;
  manager->StartScrollbarDrag(apzc->GetGuid(),
                              AsyncDragMetrics(scrollId, 0, dragBlockId, 5,
                                               ScrollDirection::eVertical));

  // Drag the scrollbar down to y=75. (The total height is 100.)
  for (int mouseY = 10; mouseY <= 75; mouseY += 5) {
    mcc->AdvanceByMillis(10);
    // We do a hit test for every mouse event, including mousemoves.
    QueueHitOnVerticalScrollbar();
    MouseMove(manager, ScreenIntPoint(75, mouseY), mcc->Time());
  }

  // We should have scrolled past y>500 at least (total scrollable rect height
  // is 1000).
  EXPECT_GT(ScrollY(), 500);

  // Shrink the scrollable rect height to 500.
  ModifyFrameMetrics(layers[1], [](ScrollMetadata&, FrameMetrics& aMetrics) {
    aMetrics.SetScrollableRect(CSSRect(0, 0, 50, 500));
  });
  UpdateHitTestingTree();

  // Continue the drag to near the bottom, y=95.
  // Check that the scroll position never gets out of bounds. (With the
  // scrollable rect height now 500, the max vertical scroll position is 400.)
  for (int mouseY = 80; mouseY <= 95; mouseY += 5) {
    mcc->AdvanceByMillis(10);
    QueueHitOnVerticalScrollbar();
    MouseMove(manager, ScreenIntPoint(75, mouseY), mcc->Time());
    EXPECT_LE(ScrollY(), 400);
  }

  // End the drag.
  mcc->AdvanceByMillis(10);
  QueueHitOnVerticalScrollbar();
  MouseUp(manager, ScreenIntPoint(75, 95), mcc->Time());

  // We should end up at the bottom of the new scroll range (and not out of
  // bounds).
  EXPECT_EQ(ScrollY(), 400);
}

TEST_F(APZScrollbarDraggingTester, PointerWarpedWhenScrollableRectGrows) {
  SCOPED_GFX_PREF_BOOL("apz.drag.enabled", true);
  CreateLayerTreeWithVerticalScrollbar();

  std::vector<ScreenIntPoint> warps;
  EXPECT_CALL(*mcc, WarpPointer(_))
      .WillRepeatedly([&](const ScreenIntPoint& aPoint) {
        warps.push_back(aPoint);
        return true;
      });

  DragThenGrowScrollableRect();
  EXPECT_TRUE(warps.empty());

  DragTo(50);
  ASSERT_EQ(warps.size(), 1u);
  EXPECT_EQ(warps[0].x, 75);
  // The thumb moved up as the range grew, and the pointer must follow it.
  EXPECT_LT(warps[0].y, 50);
  ParentLayerCoord scrollAtWarp = ScrollY();

  // The pointer arrives at the warp target. The scroll position must not jump
  // as if the pointer were still mapped to the scrollable rect from before.
  DragTo(warps[0].y);
  EXPECT_NEAR(ScrollY(), scrollAtWarp, 30);

  // Further movement scrolls relative to the new range, without more warps.
  DragTo(warps[0].y + 5);
  EXPECT_GT(ScrollY(), scrollAtWarp + 50);
  EXPECT_EQ(warps.size(), 1u);

  mcc->AdvanceByMillis(10);
  QueueHitOnVerticalScrollbar();
  MouseUp(manager, ScreenIntPoint(75, warps[0].y + 5), mcc->Time());
}

TEST_F(APZScrollbarDraggingTester, NoPointerWarpWhenPrefDisabled) {
  SCOPED_GFX_PREF_BOOL("apz.drag.enabled", true);
  SCOPED_GFX_PREF_BOOL("apz.drag.warp_pointer.enabled", false);
  CreateLayerTreeWithVerticalScrollbar();

  EXPECT_CALL(*mcc, WarpPointer(_)).Times(0);

  DragThenGrowScrollableRect();
  DragTo(50);
  DragTo(55);

  mcc->AdvanceByMillis(10);
  QueueHitOnVerticalScrollbar();
  MouseUp(manager, ScreenIntPoint(75, 55), mcc->Time());
}

TEST_F(APZScrollbarDraggingTester, EventsQueuedBeforeWarpUseOldBaseline) {
  SCOPED_GFX_PREF_BOOL("apz.drag.enabled", true);
  CreateLayerTreeWithVerticalScrollbar();

  std::vector<ScreenIntPoint> warps;
  EXPECT_CALL(*mcc, WarpPointer(_))
      .WillRepeatedly([&](const ScreenIntPoint& aPoint) {
        warps.push_back(aPoint);
        return true;
      });

  DragThenGrowScrollableRect();
  DragTo(50);
  ASSERT_EQ(warps.size(), 1u);
  ParentLayerCoord scrollAtWarp = ScrollY();

  // An event that was queued before the warp still has the old pointer
  // position. It is mapped with the scrollable rect from before the warp.
  DragTo(55);
  EXPECT_NEAR(ScrollY(), scrollAtWarp + 50, 15);

  // Once an event arrives at the warp target the new baseline takes over.
  DragTo(warps[0].y);
  EXPECT_NEAR(ScrollY(), scrollAtWarp, 30);
  DragTo(warps[0].y + 5);
  EXPECT_GT(ScrollY(), scrollAtWarp + 50);
  EXPECT_EQ(warps.size(), 1u);

  mcc->AdvanceByMillis(10);
  QueueHitOnVerticalScrollbar();
  MouseUp(manager, ScreenIntPoint(75, warps[0].y + 5), mcc->Time());
}

TEST_F(APZScrollbarDraggingTester, DeclinedPointerWarpKeepsOldBaseline) {
  SCOPED_GFX_PREF_BOOL("apz.drag.enabled", true);
  CreateLayerTreeWithVerticalScrollbar();

  // The request is accepted but the pointer never moves, as if the compositor
  // ignored it.
  int warpCount = 0;
  EXPECT_CALL(*mcc, WarpPointer(_)).WillRepeatedly([&](const ScreenIntPoint&) {
    warpCount++;
    return true;
  });

  DragThenGrowScrollableRect();
  DragTo(50);
  EXPECT_EQ(warpCount, 1);
  ParentLayerCoord previous = ScrollY();

  // The pointer keeps moving from where it was. The scroll position follows
  // it with the old scrollable rect, without jumping.
  for (int mouseY = 55; mouseY <= 75; mouseY += 5) {
    DragTo(mouseY);
    EXPECT_NEAR(ScrollY() - previous, 50, 15);
    previous = ScrollY();
  }
  EXPECT_NEAR(ScrollY(), 700, 30);

  // After giving up on the warp there are no further requests.
  SetScrollableHeight(4000);
  DragTo(80);
  EXPECT_EQ(warpCount, 1);

  mcc->AdvanceByMillis(10);
  QueueHitOnVerticalScrollbar();
  MouseUp(manager, ScreenIntPoint(75, 80), mcc->Time());
}
