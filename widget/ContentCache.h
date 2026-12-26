/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_ContentCache_h
#define mozilla_ContentCache_h

#include <stdint.h>

#include "Units.h"
#include "mozilla/Assertions.h"
#include "mozilla/CheckedInt.h"
#include "mozilla/EventForwards.h"
#include "mozilla/Maybe.h"
#include "mozilla/WritingModes.h"
#include "mozilla/ipc/IPCForwards.h"
#include "mozilla/widget/IMEData.h"
#include "nsString.h"
#include "nsTArray.h"

class nsIWidget;

namespace mozilla {

class ContentCacheInChild;
class ContentCacheInParent;

namespace dom {
class BrowserParent;
}  // namespace dom

/**
 * ContentCache stores various information of the child content.
 * This class has members which are necessary both in parent process and
 * content process.
 */

class ContentCache {
 public:
  using RectArray = CopyableTArray<LayoutDeviceIntRect>;
  using IMENotification = widget::IMENotification;

  ContentCache() = default;

  [[nodiscard]] virtual bool IsValid() const;

  [[nodiscard]] bool TextChanged() const { return mTextChanged; }
  [[nodiscard]] bool LayoutChanged() const { return mLayout.Changed(); }

  void ClearChangedFlags() {
    mTextChanged = false;
    mLayout.ClearChangedFlag();
  }

 protected:
  void AssertIfInvalid() const;

  // Whole text in the target
  Maybe<nsString> mText;

  // Start offset of the composition string.
  Maybe<uint32_t> mCompositionStart;

  struct Selection final {
    Maybe<AnchorAndFocusOffsets<uint32_t>> mRange;
    WritingMode mWritingMode;

    Selection() = default;
    explicit Selection(
        const IMENotification::SelectionChangeData& aSelectionChangeData)
        : mRange(aSelectionChangeData.ToUint32AnchorAndFocusOffsets()),
          mWritingMode(aSelectionChangeData.GetWritingMode()) {}

    [[nodiscard]] bool IsValidIn(const nsAString& aText) const {
      return mRange.isNothing() || (mRange->AnchorOffset() <= aText.Length() &&
                                    mRange->FocusOffset() <= aText.Length());
    }

    explicit Selection(const WidgetQueryContentEvent& aQuerySelectedTextEvent);

    [[nodiscard]] bool HasRange() const { return mRange.isSome(); }
    [[nodiscard]] bool IsCollapsed() const {
      return mRange.isNothing() || mRange->Collapsed();
    }
    [[nodiscard]] bool Reversed() const {
      MOZ_ASSERT(mRange.isSome());
      return mRange->Reversed();
    }
    [[nodiscard]] uint32_t StartOffset() const {
      MOZ_ASSERT(mRange.isSome());
      return mRange->MinOffset();
    }
    [[nodiscard]] uint32_t EndOffset() const {
      MOZ_ASSERT(mRange.isSome());
      return mRange->MaxOffset();
    }
    [[nodiscard]] uint32_t Length() const {
      MOZ_ASSERT(mRange.isSome());
      return mRange->Length();
    }
    [[nodiscard]] uint32_t StartOffsetOr(uint32_t aDefaultOffset) const {
      return mRange.isSome() ? mRange->MinOffset() : aDefaultOffset;
    }
    [[nodiscard]] uint32_t EndOffsetOr(uint32_t aDefaultOffset) const {
      return mRange.isSome() ? mRange->MaxOffset() : aDefaultOffset;
    }
  };
  Maybe<Selection> mSelection;

  [[nodiscard]] const LayoutDeviceIntRect& SelectionStartCharRectRef() const {
    MOZ_ASSERT(mSelection.isSome());
    return mSelection->Reversed() ? mLayout.SelectionFocusCharRectRef()
                                  : mLayout.SelectionAnchorCharRectRef();
  }
  [[nodiscard]] const LayoutDeviceIntRect& SelectionStartPrevCharRectRef()
      const {
    MOZ_ASSERT(mSelection.isSome());
    return mSelection->Reversed() ? mLayout.SelectionFocusPrevCharRectRef()
                                  : mLayout.SelectionAnchorPrevCharRectRef();
  }
  [[nodiscard]] const LayoutDeviceIntRect& SelectionEndCharRectRef() const {
    MOZ_ASSERT(mSelection.isSome());
    return mSelection->Reversed() ? mLayout.SelectionAnchorCharRectRef()
                                  : mLayout.SelectionFocusCharRectRef();
  }
  [[nodiscard]] const LayoutDeviceIntRect& SelectionEndPrevCharRectRef() const {
    MOZ_ASSERT(mSelection.isSome());
    return mSelection->Reversed() ? mLayout.SelectionAnchorPrevCharRectRef()
                                  : mLayout.SelectionFocusPrevCharRectRef();
  }

  struct TextRectArray final {
    uint32_t mStart = 0u;
    RectArray mRects;

    explicit TextRectArray(uint32_t aStartOffset) : mStart(aStartOffset) {}

    bool HasRects() const { return Length() > 0; }
    uint32_t StartOffset() const { return mStart; }
    uint32_t EndOffset() const {
      CheckedInt<uint32_t> endOffset =
          CheckedInt<uint32_t>(mStart) + mRects.Length();
      return endOffset.isValid() ? endOffset.value() : UINT32_MAX;
    }
    uint32_t Length() const { return EndOffset() - mStart; }
    bool IsOffsetInRange(uint32_t aOffset) const {
      return StartOffset() <= aOffset && aOffset < EndOffset();
    }
    bool IsRangeCompletelyInRange(uint32_t aOffset, uint32_t aLength) const {
      CheckedInt<uint32_t> endOffset = CheckedInt<uint32_t>(aOffset) + aLength;
      if (NS_WARN_IF(!endOffset.isValid())) {
        return false;
      }
      return IsOffsetInRange(aOffset) && aOffset + aLength <= EndOffset();
    }
    bool IsOverlappingWith(uint32_t aOffset, uint32_t aLength) const {
      if (!HasRects() || aOffset == UINT32_MAX || !aLength) {
        return false;
      }
      CheckedInt<uint32_t> endOffset = CheckedInt<uint32_t>(aOffset) + aLength;
      if (NS_WARN_IF(!endOffset.isValid())) {
        return false;
      }
      return aOffset < EndOffset() && endOffset.value() > mStart;
    }
    LayoutDeviceIntRect GetRect(uint32_t aOffset) const;
    LayoutDeviceIntRect GetUnionRect(uint32_t aOffset, uint32_t aLength) const;
    LayoutDeviceIntRect GetUnionRectAsFarAsPossible(
        uint32_t aOffset, uint32_t aLength, bool aRoundToExistingOffset) const;

   private:
    // For ParamTraits<TextRectArray>
    TextRectArray() = default;

    friend struct IPC::ParamTraits<ContentCache::TextRectArray>;
    ALLOW_DEPRECATED_READPARAM
  };

  class Layout {
   private:
    enum { ePrevCharRect = 1, eNextCharRect = 0 };

   public:
    void Clear() {
      ResetFirstCharRect();
      ResetSelectionRects();
      ResetTextRectArray();
      ResetLastCommitStringTextRectArray();
      ResetEditorRect();
    }
    void ResetSelectionRects() {
      ResetCaretRect();
      ResetSelectionAnchorPrevCharRect();
      ResetSelectionAnchorCharRect();
      ResetSelectionFocusPrevCharRect();
      ResetSelectionFocusCharRect();
      ResetSelectedTextRect();
    }
    [[nodiscard]] bool Changed() const { return mChanged; }
    void ClearChangedFlag() { mChanged = false; }

    /**
     * This is NOT an equivalent of copy constructor and assignment operator.
     * This treats the content layout is changed as aOther. So, the changed
     * flag may be modified if aOther has some different data.
     */
    void ChangeTo(const Layout& aOther) {
      SetFirstCharRect(aOther.mFirstCharRect);
      SetCaretRect(aOther.mCaretRect);
      SetSelectionAnchorCharRects(aOther.mSelectionAnchorCharRects);
      SetSelectionFocusCharRects(aOther.mSelectionFocusCharRects);
      SetSelectedTextRect(aOther.mSelectedTextRect);
      SetTextRectArray(aOther.mTextRectArray);
      SetLastCommitStringTextRectArray(aOther.mLastCommitStringTextRectArray);
      SetEditorRect(aOther.mEditorRect);
    }

    const LayoutDeviceIntRect& SelectionAnchorCharRectRef() const {
      return mSelectionAnchorCharRects[eNextCharRect];
    }
    const LayoutDeviceIntRect& SelectionAnchorPrevCharRectRef() const {
      return mSelectionAnchorCharRects[ePrevCharRect];
    }
    const LayoutDeviceIntRect& SelectionFocusCharRectRef() const {
      return mSelectionFocusCharRects[eNextCharRect];
    }
    const LayoutDeviceIntRect& SelectionFocusPrevCharRectRef() const {
      return mSelectionFocusCharRects[ePrevCharRect];
    }
    const LayoutDeviceIntRect& SelectedTextRectRef() const {
      return mSelectedTextRect;
    }
    const LayoutDeviceIntRect& FirstCharRectRef() const {
      return mFirstCharRect;
    }
    const LayoutDeviceIntRect& CaretRectRef() const { return mCaretRect; }
    const Maybe<TextRectArray>& MaybeTextRectArrayRef() const {
      return mTextRectArray;
    }
    const Maybe<TextRectArray>& MaybeLastCommitStringTextRectArrayRef() const {
      return mLastCommitStringTextRectArray;
    }
    const LayoutDeviceIntRect& EditorRectRef() const { return mEditorRect; }

    void ResetSelectionAnchorCharRect() {
      mChanged =
          mChanged || !mSelectionAnchorCharRects[eNextCharRect].IsEmpty();
      mSelectionAnchorCharRects[eNextCharRect].SetEmpty();
    }
    void ResetSelectionAnchorPrevCharRect() {
      mChanged =
          mChanged || !mSelectionAnchorCharRects[ePrevCharRect].IsEmpty();
      mSelectionAnchorCharRects[ePrevCharRect].SetEmpty();
    }
    void ResetSelectionFocusCharRect() {
      mChanged = mChanged || !mSelectionFocusCharRects[eNextCharRect].IsEmpty();
      mSelectionFocusCharRects[eNextCharRect].SetEmpty();
    }
    void ResetSelectionFocusPrevCharRect() {
      mChanged = mChanged || !mSelectionFocusCharRects[ePrevCharRect].IsEmpty();
      mSelectionFocusCharRects[ePrevCharRect].SetEmpty();
    }
    void ResetSelectedTextRect() {
      mChanged = mChanged || !mSelectedTextRect.IsEmpty();
      mSelectedTextRect.SetEmpty();
    }
    void ResetFirstCharRect() {
      mChanged = mChanged || !mFirstCharRect.IsEmpty();
      mFirstCharRect.SetEmpty();
    }
    void ResetCaretRect() {
      mChanged = mChanged || !mCaretRect.IsEmpty();
      mCaretRect.SetEmpty();
    }
    void ResetTextRectArray() {
      mChanged = mChanged || mTextRectArray.isSome();
      mTextRectArray.reset();
    }
    void ResetLastCommitStringTextRectArray() {
      mChanged = mChanged || mLastCommitStringTextRectArray.isSome();
      mLastCommitStringTextRectArray.reset();
    }
    void ResetEditorRect() {
      mChanged = mChanged || !mEditorRect.IsEmpty();
      mEditorRect.SetEmpty();
    }

    void SetFocusCharRectsFromAnchorCharRects() {
      SetSelectionFocusCharRects(mSelectionAnchorCharRects);
    }
    void SetSelectionAnchorCharRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mSelectionAnchorCharRects[eNextCharRect] != aRect;
      mSelectionAnchorCharRects[eNextCharRect] = std::move(aRect);
    }
    void SetSelectionAnchorPrevCharRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mSelectionAnchorCharRects[ePrevCharRect] != aRect;
      mSelectionAnchorCharRects[ePrevCharRect] = std::move(aRect);
    }
    void SetSelectionFocusCharRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mSelectionFocusCharRects[eNextCharRect] != aRect;
      mSelectionFocusCharRects[eNextCharRect] = std::move(aRect);
    }
    void SetSelectionFocusPrevCharRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mSelectionFocusCharRects[ePrevCharRect] != aRect;
      mSelectionFocusCharRects[ePrevCharRect] = std::move(aRect);
    }
    void SetSelectedTextRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mSelectedTextRect != aRect;
      mSelectedTextRect = std::move(aRect);
    }
    void SetFirstCharRect(const LayoutDeviceIntRect& aRect) {
      LayoutDeviceIntRect rect(aRect);
      SetFirstCharRect(std::move(rect));
    }
    void SetFirstCharRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mFirstCharRect != aRect;
      mFirstCharRect = std::move(aRect);
    }
    void SetCaretRect(const LayoutDeviceIntRect& aRect) {
      LayoutDeviceIntRect rect(aRect);
      SetCaretRect(std::move(rect));
    }
    void SetCaretRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mCaretRect != aRect;
      mCaretRect = std::move(aRect);
    }
    void SetTextRectArray(uint32_t aStartOffset, RectArray&& aRects) {
      if (mTextRectArray.isSome()) {
        mChanged = mChanged || mTextRectArray->mStart != aStartOffset ||
                   mTextRectArray->mRects != aRects;
        mTextRectArray->mStart = aStartOffset;
        mTextRectArray->mRects = std::move(aRects);
        return;
      }
      mChanged = true;
      mTextRectArray.emplace(aStartOffset);
      mTextRectArray->mRects = std::move(aRects);
    }
    void SetLastCommitStringTextRectArray(uint32_t aStartOffset,
                                          RectArray&& aRects) {
      if (mLastCommitStringTextRectArray.isSome()) {
        mChanged = mChanged ||
                   mLastCommitStringTextRectArray->mStart != aStartOffset ||
                   mLastCommitStringTextRectArray->mRects != aRects;
        mLastCommitStringTextRectArray->mStart = aStartOffset;
        mLastCommitStringTextRectArray->mRects = std::move(aRects);
        return;
      }
      mChanged = true;
      mLastCommitStringTextRectArray.emplace(aStartOffset);
      mLastCommitStringTextRectArray->mRects = std::move(aRects);
    }
    void SetEditorRect(const LayoutDeviceIntRect& aRect) {
      LayoutDeviceIntRect rect(aRect);
      SetEditorRect(std::move(rect));
    }
    void SetEditorRect(LayoutDeviceIntRect&& aRect) {
      mChanged = mChanged || mEditorRect != aRect;
      mEditorRect = std::move(aRect);
    }

    /**
     * Called by ContentCacheInChild when it modifies mCompositionStart.
     * NOTE: mCompositionStart is managed with layout data in
     * ContentCacheInChild but it'll be handled as a kind of Selection in
     * ContentCacheInParent. Therefore, Layout shouldn't own it.
     */
    void SetCompositionStart(ContentCacheInChild&, uint32_t aCompositionStart);
    void ResetCompositionStart(ContentCacheInChild&);

   private:
    void SetSelectionAnchorCharRects(const LayoutDeviceIntRect (&aRects)[2]) {
      mChanged = mChanged || mSelectionAnchorCharRects[0] != aRects[0] ||
                 mSelectionAnchorCharRects[1] != aRects[1];
      std::copy(std::begin(aRects), std::end(aRects),
                std::begin(mSelectionAnchorCharRects));
    }
    void SetSelectionFocusCharRects(const LayoutDeviceIntRect (&aRects)[2]) {
      mChanged = mChanged || mSelectionFocusCharRects[0] != aRects[0] ||
                 mSelectionFocusCharRects[1] != aRects[1];
      std::copy(std::begin(aRects), std::end(aRects),
                std::begin(mSelectionFocusCharRects));
    }
    void SetSelectedTextRect(const LayoutDeviceIntRect& aRect) {
      SetSelectedTextRect(LayoutDeviceIntRect(aRect));
    }
    void SetTextRectArray(const Maybe<TextRectArray>& aRects) {
      if (aRects.isNothing()) {
        ResetTextRectArray();
        return;
      }
      RectArray rects(aRects->mRects);
      SetTextRectArray(aRects->mStart, std::move(rects));
    }
    void SetLastCommitStringTextRectArray(const Maybe<TextRectArray>& aRects) {
      if (aRects.isNothing()) {
        ResetLastCommitStringTextRectArray();
        return;
      }
      RectArray rects(aRects->mRects);
      SetLastCommitStringTextRectArray(aRects->mStart, std::move(rects));
    }

    // Character rects at previous and next character of anchor and focus of
    // mSelection. The reason why ContentCache needs to store each previous
    // character of them is IME may query character rect of the last character
    // of a line when caret is at the end of the line. Note that use
    // ePrevCharRect and eNextCharRect for accessing each item.
    LayoutDeviceIntRect mSelectionAnchorCharRects[2];
    LayoutDeviceIntRect mSelectionFocusCharRects[2];

    // Whole rect of selected text. This is empty if the selection is collapsed.
    LayoutDeviceIntRect mSelectedTextRect;

    // Stores first char rect because Yosemite's Japanese IME sometimes tries
    // to query it.  If there is no text, this is caret rect.
    LayoutDeviceIntRect mFirstCharRect;

    // The caret rect which must be at mSelection.StartOffset().
    LayoutDeviceIntRect mCaretRect;

    Maybe<TextRectArray> mTextRectArray;
    Maybe<TextRectArray> mLastCommitStringTextRectArray;

    LayoutDeviceIntRect mEditorRect;
    bool mChanged = false;

    friend struct IPC::ParamTraits<ContentCache>;
    friend struct IPC::ParamTraits<ContentCache::Layout>;
    ALLOW_DEPRECATED_READPARAM
  };
  Layout mLayout;

  // This is set to true when mText is modified and reset when WriteParam copies
  // the data. This is available only when this is a ContentCacheInChild or a
  // received copy in BrowserParent.
  bool mTextChanged = false;

  friend class ContentCacheInParent;
  friend struct IPC::ParamTraits<ContentCache>;
  friend struct IPC::ParamTraits<ContentCache::Selection>;
  friend struct IPC::ParamTraits<ContentCache::TextRectArray>;
  friend struct IPC::ParamTraits<ContentCache::Layout>;
  friend std::string format_as(const Selection&);
  friend std::string format_as(const TextRectArray&);

  ALLOW_DEPRECATED_READPARAM
};

class ContentCacheInChild final : public ContentCache {
 public:
  ContentCacheInChild() = default;

  /**
   * Called when composition event will be dispatched in this process from
   * PuppetWidget.
   */
  void OnCompositionEvent(const WidgetCompositionEvent& aCompositionEvent);

  /**
   * When IME loses focus, this should be called and making this forget the
   * content for reducing footprint.
   */
  void Clear();

  /**
   * Cache*() retrieves the latest content information and store them.
   * Be aware, CacheSelection() calls CacheCaretAndTextRects(),
   * CacheCaretAndTextRects() calls CacheCaret() and CacheTextRects(), and
   * CacheText() calls CacheSelection().  So, related data is also retrieved
   * automatically.
   */
  bool CacheEditorRect(nsIWidget* aWidget,
                       const IMENotification* aNotification = nullptr);
  bool CacheCaretAndTextRects(nsIWidget* aWidget,
                              const IMENotification* aNotification = nullptr);
  bool CacheText(nsIWidget* aWidget,
                 const IMENotification* aNotification = nullptr);

  bool CacheAll(nsIWidget* aWidget,
                const IMENotification* aNotification = nullptr);

  /**
   * SetSelection() modifies selection with specified raw data. And also this
   * tries to retrieve text rects too.
   *
   * @return true if the selection is cached.  Otherwise, false.
   */
  [[nodiscard]] bool SetSelection(
      nsIWidget* aWidget,
      const IMENotification::SelectionChangeData& aSelectionChangeData);

 private:
  bool QueryCharRect(nsIWidget* aWidget, uint32_t aOffset,
                     LayoutDeviceIntRect& aCharRect) const;
  bool QueryCharRectArray(nsIWidget* aWidget, uint32_t aOffset,
                          uint32_t aLength, RectArray& aCharRectArray) const;
  bool CacheSelection(nsIWidget* aWidget,
                      const IMENotification* aNotification = nullptr);
  bool CacheCaret(nsIWidget* aWidget,
                  const IMENotification* aNotification = nullptr);
  bool CacheTextRects(nsIWidget* aWidget,
                      const IMENotification* aNotification = nullptr);

  // Once composition is committed, all of the commit string may be composed
  // again by Kakutei-Undo of Japanese IME.  Therefore, we need to keep
  // storing the last composition start to cache all character rects of the
  // last commit string.
  Maybe<OffsetAndData<uint32_t>> mLastCommit;
};

class ContentCacheInParent final : public ContentCache {
 public:
  ContentCacheInParent() = delete;
  explicit ContentCacheInParent(dom::BrowserParent& aBrowserParent);

  [[nodiscard]] virtual bool IsValid() const final;

  /**
   * AssignContent() is called when BrowserParent receives ContentCache from
   * the content process.  This doesn't copy composition information because
   * it's managed by BrowserParent itself.
   */
  void AssignContent(const ContentCache& aOther, nsIWidget* aWidget,
                     const IMENotification* aNotification = nullptr);

  /**
   * HandleQueryContentEvent() sets content data to aEvent.mReply.
   *
   * For eQuerySelectedText, fail if the cache doesn't contain the whole
   *  selected range. (This shouldn't happen because PuppetWidget should have
   *  already sent the whole selection.)
   *
   * For eQueryTextContent, fail only if the cache doesn't overlap with
   *  the queried range. Note the difference from above. We use
   *  this behavior because a normal eQueryTextContent event is allowed to
   *  have out-of-bounds offsets, so that widget can request content without
   *  knowing the exact length of text. It's up to widget to handle cases when
   *  the returned offset/length are different from the queried offset/length.
   *
   * For eQueryTextRect, fail if cached offset/length aren't equals to input.
   *   Cocoa widget always queries selected offset, so it works on it.
   *
   * For eQueryCaretRect, fail if cached offset isn't equals to input
   *
   * For eQueryEditorRect, always success
   */
  bool HandleQueryContentEvent(WidgetQueryContentEvent& aEvent,
                               nsIWidget* aWidget) const;

  /**
   * OnCompositionEvent() should be called before sending composition string.
   * This returns true if the event should be sent.  Otherwise, false.
   */
  bool OnCompositionEvent(const WidgetCompositionEvent& aCompositionEvent);

  /**
   * OnSelectionEvent() should be called before sending selection event.
   */
  void OnSelectionEvent(const WidgetSelectionEvent& aSelectionEvent);

  /**
   * OnContentCommandEvent() should called before sending a content command
   * event.
   */
  void OnContentCommandEvent(
      const WidgetContentCommandEvent& aContentCommandEvent);

  /**
   * OnEventNeedingAckHandled() should be called after the child process
   * handles a sent event which needs acknowledging.
   *
   * WARNING: This may send notifications to IME.  That might cause destroying
   *          BrowserParent or aWidget.  Therefore, the caller must not destroy
   *          this instance during a call of this method.
   */
  void OnEventNeedingAckHandled(nsIWidget* aWidget, EventMessage aMessage,
                                uint32_t aCompositionId);

  /**
   * RequestIMEToCommitComposition() requests aWidget to commit or cancel
   * composition.  If it's handled synchronously, this returns true.
   *
   * @param aWidget     The widget to be requested to commit or cancel
   *                    the composition.
   * @param aCancel     When the caller tries to cancel the composition, true.
   *                    Otherwise, i.e., tries to commit the composition, false.
   * @param aCompositionId
   *                    The composition ID which should be committed or
   *                    canceled.
   * @param aCommittedString    The committed string (i.e., the last data of
   *                            dispatched composition events during requesting
   *                            IME to commit composition.
   * @return            Whether the composition is actually committed
   *                    synchronously.
   */
  bool RequestIMEToCommitComposition(nsIWidget* aWidget, bool aCancel,
                                     uint32_t aCompositionId,
                                     nsAString& aCommittedString);

  /**
   * MaybeNotifyIME() may notify IME of the notification.  If child process
   * hasn't been handled all sending events yet, this stores the notification
   * and flush it later.
   */
  void MaybeNotifyIME(nsIWidget& aWidget, const IMENotification& aNotification);

 private:
  struct HandlingCompositionData;

  // Return true when the widget in this process thinks that IME has
  // composition.  So, this returns true when there is at least one handling
  // composition data and the last handling composition has not dispatched
  // composition commit event to the remote process yet.
  [[nodiscard]] bool WidgetHasComposition() const {
    return !mHandlingCompositions.IsEmpty() &&
           !mHandlingCompositions.LastElement().mSentCommitEvent;
  }

  // Return true if there is a pending composition which has already sent
  // a commit event to the remote process, but not yet handled by it.
  [[nodiscard]] bool HasPendingCommit() const {
    for (const HandlingCompositionData& data : mHandlingCompositions) {
      if (data.mSentCommitEvent) {
        return true;
      }
    }
    return false;
  }

  // Return the number of composition events and set selection events which were
  // sent to the remote process, but we've not verified that the remote process
  // finished handling it.
  [[nodiscard]] uint32_t PendingEventsNeedingAck() const {
    uint32_t ret = mPendingSetSelectionEventNeedingAck +
                   mPendingContentCommandEventNeedingAck;
    for (const HandlingCompositionData& data : mHandlingCompositions) {
      ret += data.mPendingEventsNeedingAck;
    }
    return ret;
  }

  [[nodiscard]] HandlingCompositionData* GetHandlingCompositionData(
      uint32_t aCompositionId) {
    for (HandlingCompositionData& data : mHandlingCompositions) {
      if (data.mCompositionId == aCompositionId) {
        return &data;
      }
    }
    return nullptr;
  }
  [[nodiscard]] const HandlingCompositionData* GetHandlingCompositionData(
      uint32_t aCompositionId) const {
    return const_cast<ContentCacheInParent*>(this)->GetHandlingCompositionData(
        aCompositionId);
  }

  IMENotification mPendingContentChange;
  IMENotification mPendingCompositionUpdate;

#if MOZ_DIAGNOSTIC_ASSERT_ENABLED
  // Log of event messages to be output to crash report.
  nsTArray<EventMessage> mDispatchedEventMessages;
  nsTArray<EventMessage> mReceivedEventMessages;
  // Log of RequestIMEToCommitComposition() in the last 2 compositions.
  enum class RequestIMEToCommitCompositionResult : uint8_t {
    eToOldCompositionReceived,
    eToUnknownCompositionReceived,
    eToCommittedCompositionReceived,
    eReceivedAfterBrowserParentBlur,
    eReceivedButNoTextComposition,
    eReceivedButForDifferentTextComposition,
    eHandledAsynchronously,
    eHandledSynchronously,
  };
  const char* ToReadableText(
      RequestIMEToCommitCompositionResult aResult) const {
    switch (aResult) {
      case RequestIMEToCommitCompositionResult::eToOldCompositionReceived:
        return "Commit request is not handled because it's for "
               "older composition";
      case RequestIMEToCommitCompositionResult::eToUnknownCompositionReceived:
        return "Commit request is not handled because it's for "
               "unknown composition";
      case RequestIMEToCommitCompositionResult::eToCommittedCompositionReceived:
        return "Commit request is not handled because BrowserParent has "
               "already "
               "sent commit event for the composition";
      case RequestIMEToCommitCompositionResult::eReceivedAfterBrowserParentBlur:
        return "Commit request is handled with stored composition string "
               "because BrowserParent has already lost focus";
      case RequestIMEToCommitCompositionResult::eReceivedButNoTextComposition:
        return "Commit request is not handled because there is no "
               "TextComposition instance";
      case RequestIMEToCommitCompositionResult::
          eReceivedButForDifferentTextComposition:
        return "Commit request is handled with stored composition string "
               "because new TextComposition is active";
      case RequestIMEToCommitCompositionResult::eHandledAsynchronously:
        return "Commit request is handled but IME doesn't commit current "
               "composition synchronously";
      case RequestIMEToCommitCompositionResult::eHandledSynchronously:
        return "Commit request is handled synchronously";
      default:
        return "Unknown reason";
    }
  }
  nsTArray<RequestIMEToCommitCompositionResult>
      mRequestIMEToCommitCompositionResults;
#endif  // MOZ_DIAGNOSTIC_ASSERT_ENABLED

  // Stores pending compositions (meaning eCompositionStart was dispatched, but
  // eCompositionCommit(AsIs) has not been handled by the remote process yet).
  struct HandlingCompositionData {
    // The lasted composition string which was sent to the remote process.
    nsString mCompositionString;
    // The composition ID of a handling composition with the instance.
    uint32_t mCompositionId;
    // Increased when sending composition events and decreased when the
    // remote process finished handling the events.
    uint32_t mPendingEventsNeedingAck = 0u;
    // true if eCompositionCommit(AsIs) has already been sent to the remote
    // process.
    bool mSentCommitEvent = false;

    explicit HandlingCompositionData(uint32_t aCompositionId)
        : mCompositionId(aCompositionId) {}
  };
  AutoTArray<HandlingCompositionData, 2> mHandlingCompositions;

  // mBrowserParent is owner of the instance.
  dom::BrowserParent& MOZ_NON_OWNING_REF mBrowserParent;
  // This is not nullptr only while the instance is requesting IME to
  // composition.  Then, data value of dispatched composition events should
  // be stored into the instance.
  nsAString* mCommitStringByRequest;
  // mCompositionStartInChild stores current composition start offset in the
  // remote process.
  Maybe<uint32_t> mCompositionStartInChild;
  // Increased when sending eSetSelection events and decreased when the remote
  // process finished handling the events.  Note that eSetSelection may be
  // dispatched without composition.  Therefore, we need to count it with this.
  uint32_t mPendingSetSelectionEventNeedingAck = 0u;
  // Increased when sending WidgetContentCommandEvent events and decreased when
  // the remote process finished handling them.
  uint32_t mPendingContentCommandEventNeedingAck = 0u;
  // mPendingCommitLength is commit string length of the first pending
  // composition.  This is used by relative offset query events when querying
  // new composition start offset.
  // Note that when mHandlingCompositions has 2 or more elements, i.e., there
  // are 2 or more pending compositions, this cache won't be used because in
  // such case, anyway ContentCacheInParent cannot return proper character rect.
  uint32_t mPendingCommitLength;
  // mIsChildIgnoringCompositionEvents is set to true if the child process
  // requests commit composition whose commit has already been sent to it.
  // Then, set to false when the child process ignores the commit event.
  bool mIsChildIgnoringCompositionEvents;

  /**
   * When following methods' aRoundToExistingOffset is true, even if specified
   * offset or range is out of bounds, the result is computed with the existing
   * cache forcibly.
   */
  bool GetCaretRect(uint32_t aOffset, bool aRoundToExistingOffset,
                    LayoutDeviceIntRect& aCaretRect) const;
  bool GetTextRect(uint32_t aOffset, bool aRoundToExistingOffset,
                   LayoutDeviceIntRect& aTextRect) const;
  bool GetUnionTextRects(uint32_t aOffset, uint32_t aLength,
                         bool aRoundToExistingOffset,
                         LayoutDeviceIntRect& aUnionTextRect) const;

  void FlushPendingNotifications(nsIWidget* aWidget);

#if MOZ_DIAGNOSTIC_ASSERT_ENABLED
  /**
   * Remove unnecessary messages from mDispatchedEventMessages and
   * mReceivedEventMessages.
   */
  void RemoveUnnecessaryEventMessageLog();

  /**
   * Append event message log to aLog.
   */
  void AppendEventMessageLog(nsACString& aLog) const;
#endif  // #if MOZ_DIAGNOSTIC_ASSERT_ENABLED
};

}  // namespace mozilla

#endif  // mozilla_ContentCache_h
