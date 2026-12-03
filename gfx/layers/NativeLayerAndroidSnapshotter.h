/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#ifndef mozilla_layers_NativeLayerAndroidSnapshotter_h
#define mozilla_layers_NativeLayerAndroidSnapshotter_h
#include "mozilla/Range.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/layers/AndroidSurfaceControl.h"
#include "mozilla/layers/NativeLayer.h"
#include "mozilla/layers/SurfacePoolAndroid.h"

namespace mozilla::layers {
class NativeLayerRootAndroid;

// Geometry is copied at successful submission, not read from mutable layers.
struct AndroidSnapshotLayer {
  RefPtr<AndroidSurfaceControl::Surface> mControl;
  RefPtr<SurfacePoolHandleAndroid> mPool;
  gfx::IntSize mSize;
  gfx::IntRect mDisplay, mClip;
  double mScaleX = 1, mScaleY = 1, mOffsetX = 0, mOffsetY = 0;
  bool mOpaque = false;
};

// Premultiplied BGRA, top-left origin. Frames are immutable after publication;
// queued profiler readbacks retain their own frame even if targets are reused.
class AndroidSnapshotFrame final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(AndroidSnapshotFrame)
  static RefPtr<AndroidSnapshotFrame> Create(const gfx::IntSize&);
  static RefPtr<AndroidSnapshotFrame> Resize(const AndroidSnapshotFrame&,
                                             const gfx::IntRect&,
                                             const gfx::IntSize&);

  gfx::IntSize Size() const { return mSize; }

  size_t ByteLength() const { return mByteLength; }

  const uint8_t* Data() const { return mData.get(); }

  bool CopyTo(uint8_t*, int32_t, const gfx::IntSize&, gfx::SurfaceFormat) const;
  static bool Composite(AndroidSnapshotFrame&, const AndroidSnapshotFrame&,
                        const AndroidSnapshotLayer&);

 private:
  friend class NativeLayerRootAndroid;
  AndroidSnapshotFrame(const gfx::IntSize&, size_t, UniquePtr<uint8_t[]>&&);
  ~AndroidSnapshotFrame() = default;
  const gfx::IntSize mSize;
  const size_t mByteLength;
  UniquePtr<uint8_t[]> mData;
};

class NativeLayerRootSnapshotterAndroid final
    : public NativeLayerRootSnapshotter {
 public:
  explicit NativeLayerRootSnapshotterAndroid(NativeLayerRootAndroid*);
  ~NativeLayerRootSnapshotterAndroid() override;
  bool ReadbackPixels(const gfx::IntSize&, gfx::SurfaceFormat,
                      const Range<uint8_t>&) override;
  already_AddRefed<profiler_screenshots::RenderSource> GetWindowContents(
      const gfx::IntSize&) override;
  already_AddRefed<profiler_screenshots::DownscaleTarget> CreateDownscaleTarget(
      const gfx::IntSize&) override;
  already_AddRefed<profiler_screenshots::AsyncReadbackBuffer>
  CreateAsyncReadbackBuffer(const gfx::IntSize&) override;

 private:
  const RefPtr<NativeLayerRootAndroid> mRoot;
};
}  // namespace mozilla::layers
#endif
