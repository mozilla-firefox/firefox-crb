/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_TextureRecorded_h
#define mozilla_layers_TextureRecorded_h

#include "TextureClient.h"
#include "mozilla/layers/CanvasChild.h"
#include "mozilla/layers/LayersTypes.h"

namespace mozilla {
namespace layers {

class RecordedTextureData final : public TextureData {
 public:
  RecordedTextureData(already_AddRefed<CanvasChild> aCanvasChild,
                      gfx::IntSize aSize, gfx::SurfaceFormat aFormat);

  void FillInfo(TextureData::Info& aInfo) const final;

  // Must be called before the first Lock, which creates the remote DrawTarget.
  void SetPreferAcceleration(bool aPreferAcceleration) {
    MOZ_ASSERT(!mDrawTargetCreationAttempted);
    mPreferAcceleration = aPreferAcceleration;
  }

  void InvalidateContents() final;

  bool Lock(OpenMode aMode) final;

  void Unlock() final;

  already_AddRefed<gfx::DrawTarget> BorrowDrawTarget() final;

  void EndDraw() final;

  // Release the caller's reference to the borrowed draw target.
  void ReturnDrawTarget(already_AddRefed<gfx::DrawTarget> aDT) final;

  // Return a snapshot of the recorded texture for reading.
  //
  // Reuse the wrapper while it still represents the current draw target
  // contents. Otherwise, wrap the cached snapshot or take a new one.
  already_AddRefed<gfx::SourceSurface> BorrowSnapshot() final;

  void ReturnSnapshot(already_AddRefed<gfx::SourceSurface> aSnapshot) final;

  void Deallocate(LayersIPCChannel* aAllocator) final;

  bool Serialize(SurfaceDescriptor& aDescriptor) final;

  void OnForwardedToHost() final;

  TextureFlags GetTextureFlags() const final;

  bool RequiresRefresh() const final;

  already_AddRefed<FwdTransactionTracker> UseCompositableForwarder(
      CompositableForwarder* aForwarder) final;

  RecordedTextureData* AsRecordedTextureData() final { return this; }

  const RemoteTextureOwnerId mRemoteTextureOwnerId;

 protected:
  friend class gfx::DrawTargetRecording;

  // Prepare the recorded texture for a write to its draw target.
  //
  // Drop the cached snapshot and detach its wrapper. A wrapper still held by
  // a caller may need a copy of its cached pixels before buffer reuse.
  void DrawTargetWillChange();

 private:
  DISALLOW_COPY_AND_ASSIGN(RecordedTextureData);

  ~RecordedTextureData() override;

  // Detach the snapshot wrapper and release the texture's reference to it.
  //
  // If aInvalidate is set, preserve cached pixels for callers that still
  // hold the wrapper when its backing buffer may be overwritten.
  void DetachAndReleaseSnapshotWrapper(bool aInvalidate = false);

  RefPtr<CanvasChild> mCanvasChild;
  gfx::IntSize mSize;
  gfx::SurfaceFormat mFormat;
  RefPtr<gfx::DrawTargetRecording> mDT;
  // Snapshot recorded ahead of time when caching CPU readback data.
  RefPtr<gfx::SourceSurface> mSnapshot;
  // Reusable wrapper for the recorded snapshot returned by BorrowSnapshot.
  RefPtr<gfx::SourceSurface> mSnapshotWrapper;
  OpenMode mLockedMode = OpenMode::OPEN_NONE;
  RemoteTextureId mLastRemoteTextureId;
  RefPtr<layers::FwdTransactionTracker> mFwdTransactionTracker;
  bool mUsedRemoteTexture = false;
  bool mInvalidContents = true;
  bool mDrawTargetCreationAttempted = false;
  bool mPreferAcceleration = false;
};

}  // namespace layers
}  // namespace mozilla

#endif  // mozilla_layers_TextureRecorded_h
