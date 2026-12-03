/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "NativeLayerAndroidSnapshotter.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>

#include "mozilla/gfx/2D.h"
#include "mozilla/layers/NativeLayerAndroid.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {
namespace {
bool ValidSnapshotCrop(const gfx::IntSize& aSize, const gfx::IntRect& aRect) {
  return !aRect.IsEmpty() && aRect.x >= 0 && aRect.y >= 0 &&
         int64_t(aRect.x) + aRect.width <= aSize.width &&
         int64_t(aRect.y) + aRect.height <= aSize.height;
}

uint8_t SnapshotByte(double aValue) {
  return uint8_t(std::clamp(std::lround(aValue), 0L, 255L));
}

class AndroidSnapshotRenderSource final
    : public profiler_screenshots::RenderSource {
 public:
  explicit AndroidSnapshotRenderSource(RefPtr<AndroidSnapshotFrame> aFrame)
      : RenderSource(aFrame->Size()), mFrame(std::move(aFrame)) {}

  const RefPtr<AndroidSnapshotFrame> mFrame;
};

class AndroidSnapshotDownscaleTarget final
    : public profiler_screenshots::DownscaleTarget {
 public:
  explicit AndroidSnapshotDownscaleTarget(const gfx::IntSize& aSize)
      : DownscaleTarget(aSize) {}

  already_AddRefed<profiler_screenshots::RenderSource> AsRenderSource()
      override {
    RefPtr<profiler_screenshots::RenderSource> result = mSource;
    return result.forget();
  }

  bool DownscaleFrom(profiler_screenshots::RenderSource* aSource,
                     const gfx::IntRect& aSourceRect,
                     const gfx::IntRect& aDestRect) override {
    mSource = nullptr;
    if (!aSource || !ValidSnapshotCrop(aSource->Size(), aSourceRect) ||
        !ValidSnapshotCrop(mSize, aDestRect)) {
      return false;
    }
    const auto* source = static_cast<AndroidSnapshotRenderSource*>(aSource);
    // ScreenshotGrabber caches fixed-size targets, while the destination rect
    // preserves the window aspect ratio. Publish a fresh full-size frame so
    // unused pixels are transparent and queued copies keep their old contents.
    auto frame = AndroidSnapshotFrame::Create(mSize);
    if (!frame) {
      return false;
    }
    AndroidSnapshotLayer geometry;
    geometry.mDisplay = aSourceRect;
    geometry.mClip = aDestRect;
    geometry.mScaleX = double(aDestRect.width) / aSourceRect.width;
    geometry.mScaleY = double(aDestRect.height) / aSourceRect.height;
    geometry.mOffsetX = aDestRect.x - aSourceRect.x * geometry.mScaleX;
    geometry.mOffsetY = aDestRect.y - aSourceRect.y * geometry.mScaleY;
    if (!AndroidSnapshotFrame::Composite(*frame, *source->mFrame, geometry)) {
      return false;
    }
    mSource = new AndroidSnapshotRenderSource(std::move(frame));
    return true;
  }

 private:
  RefPtr<AndroidSnapshotRenderSource> mSource;
};

class AndroidSnapshotReadbackBuffer final
    : public profiler_screenshots::AsyncReadbackBuffer {
 public:
  explicit AndroidSnapshotReadbackBuffer(const gfx::IntSize& aSize)
      : AsyncReadbackBuffer(aSize) {}

  void CopyFrom(profiler_screenshots::RenderSource* aSource) override {
    mFrame = nullptr;
    if (aSource && aSource->Size() == mSize) {
      mFrame = static_cast<AndroidSnapshotRenderSource*>(aSource)->mFrame;
    }
  }

  bool MapAndCopyInto(gfx::DataSourceSurface* aSurface,
                      const gfx::IntSize& aSize) override {
    if (!mFrame || !aSurface || aSurface->GetSize().width < aSize.width ||
        aSurface->GetSize().height < aSize.height) {
      return false;
    }
    gfx::DataSourceSurface::ScopedMap map(aSurface,
                                          gfx::DataSourceSurface::WRITE);
    return map.IsMapped() && mFrame->CopyTo(map.GetData(), map.GetStride(),
                                            aSize, aSurface->GetFormat());
  }

 private:
  RefPtr<AndroidSnapshotFrame> mFrame;
};
}  // namespace

AndroidSnapshotFrame::AndroidSnapshotFrame(const gfx::IntSize& aSize,
                                           size_t aLength,
                                           UniquePtr<uint8_t[]>&& aData)
    : mSize(aSize), mByteLength(aLength), mData(std::move(aData)) {}

RefPtr<AndroidSnapshotFrame> AndroidSnapshotFrame::Create(
    const gfx::IntSize& aSize) {
  if (aSize.IsEmpty() || aSize.width > INT32_MAX / 4) {
    return nullptr;
  }
  const size_t stride = size_t(aSize.width) * 4;
  if (size_t(aSize.height) > std::numeric_limits<size_t>::max() / stride) {
    return nullptr;
  }
  const size_t bytes = stride * aSize.height;
  auto data = MakeUniqueFallible<uint8_t[]>(bytes);
  if (!data) {
    return nullptr;
  }
  return new AndroidSnapshotFrame(aSize, bytes, std::move(data));
}

bool AndroidSnapshotFrame::CopyTo(uint8_t* aDest, int32_t aStride,
                                  const gfx::IntSize& aReadSize,
                                  gfx::SurfaceFormat aFormat) const {
  if (!aDest || aReadSize.IsEmpty() || aReadSize.width > mSize.width ||
      aReadSize.height > mSize.height || aStride < aReadSize.width * 4 ||
      size_t(aReadSize.height) >
          std::numeric_limits<size_t>::max() / size_t(aStride)) {
    return false;
  }
  const bool rgba = aFormat == gfx::SurfaceFormat::R8G8B8A8 ||
                    aFormat == gfx::SurfaceFormat::R8G8B8X8;
  const bool bgra = aFormat == gfx::SurfaceFormat::B8G8R8A8 ||
                    aFormat == gfx::SurfaceFormat::B8G8R8X8;
  if (!rgba && !bgra) {
    return false;
  }
  const bool opaque = aFormat == gfx::SurfaceFormat::B8G8R8X8 ||
                      aFormat == gfx::SurfaceFormat::R8G8B8X8;
  for (int32_t y = 0; y < aReadSize.height; ++y) {
    const uint8_t* src = mData.get() + size_t(y) * mSize.width * 4;
    uint8_t* dest = aDest + size_t(y) * aStride;
    for (int32_t x = 0; x < aReadSize.width; ++x) {
      dest[0] = src[rgba ? 2 : 0];
      dest[1] = src[1];
      dest[2] = src[rgba ? 0 : 2];
      dest[3] = opaque ? 255 : src[3];
      src += 4;
      dest += 4;
    }
  }
  return true;
}

bool AndroidSnapshotFrame::Composite(AndroidSnapshotFrame& aDest,
                                     const AndroidSnapshotFrame& aSource,
                                     const AndroidSnapshotLayer& aLayer) {
  if (!std::isfinite(aLayer.mScaleX) || !std::isfinite(aLayer.mScaleY) ||
      !std::isfinite(aLayer.mOffsetX) || !std::isfinite(aLayer.mOffsetY) ||
      aLayer.mScaleX == 0 || aLayer.mScaleY == 0) {
    return false;
  }
  const auto& clip = aLayer.mClip;
  const int64_t left = std::max<int64_t>(0, clip.x),
                top = std::max<int64_t>(0, clip.y);
  const int64_t right =
      std::min<int64_t>(aDest.mSize.width, int64_t(clip.x) + clip.width);
  const int64_t bottom =
      std::min<int64_t>(aDest.mSize.height, int64_t(clip.y) + clip.height);
  const auto crop = aLayer.mDisplay;
  if (crop.IsEmpty()) {
    return true;
  }
  if (!ValidSnapshotCrop(aSource.mSize, crop)) {
    return false;
  }
  for (int64_t y = top; y < bottom; ++y) {
    for (int64_t x = left; x < right; ++x) {
      const double sx = (x + 0.5 - aLayer.mOffsetX) / aLayer.mScaleX;
      const double sy = (y + 0.5 - aLayer.mOffsetY) / aLayer.mScaleY;
      if (sx < crop.x || sy < crop.y || sx >= crop.XMost() ||
          sy >= crop.YMost()) {
        continue;
      }
      const double px =
          std::clamp(sx - 0.5, double(crop.x), double(crop.XMost() - 1));
      const double py =
          std::clamp(sy - 0.5, double(crop.y), double(crop.YMost() - 1));
      const int32_t x0 = int32_t(std::floor(px)), y0 = int32_t(std::floor(py));
      const int32_t x1 = std::min(x0 + 1, crop.XMost() - 1),
                    y1 = std::min(y0 + 1, crop.YMost() - 1);
      const double fx = px - x0, fy = py - y0;
      const auto sample = [&](int c) {
        const auto at = [&](int xx, int yy) {
          return double(
              aSource.mData[(size_t(yy) * aSource.mSize.width + xx) * 4 + c]);
        };
        return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) +
               (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
      };
      const double alpha = aLayer.mOpaque ? 255 : sample(3);
      auto* dst = aDest.mData.get() + (size_t(y) * aDest.mSize.width + x) * 4;
      for (int c = 0; c < 3; ++c) {
        dst[c] = SnapshotByte(sample(c) + dst[c] * (1 - alpha / 255));
      }
      dst[3] = SnapshotByte(alpha + dst[3] * (1 - alpha / 255));
    }
  }
  return true;
}

RefPtr<AndroidSnapshotFrame> AndroidSnapshotFrame::Resize(
    const AndroidSnapshotFrame& aSource, const gfx::IntRect& aCrop,
    const gfx::IntSize& aSize) {
  if (!ValidSnapshotCrop(aSource.mSize, aCrop)) {
    return nullptr;
  }
  auto dest = Create(aSize);
  if (!dest) {
    return nullptr;
  }
  AndroidSnapshotLayer layer;
  layer.mDisplay = aCrop;
  layer.mClip = gfx::IntRect(gfx::IntPoint(), aSize);
  layer.mScaleX = double(aSize.width) / aCrop.width;
  layer.mScaleY = double(aSize.height) / aCrop.height;
  layer.mOffsetX = -aCrop.x * layer.mScaleX;
  layer.mOffsetY = -aCrop.y * layer.mScaleY;
  return Composite(*dest, aSource, layer) ? dest : nullptr;
}

NativeLayerRootSnapshotterAndroid::NativeLayerRootSnapshotterAndroid(
    NativeLayerRootAndroid* aRoot)
    : mRoot(aRoot) {}

NativeLayerRootSnapshotterAndroid::~NativeLayerRootSnapshotterAndroid() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  mRoot->mSnapshotterActive = false;
}

bool NativeLayerRootSnapshotterAndroid::ReadbackPixels(
    const gfx::IntSize& aSize, gfx::SurfaceFormat aFormat,
    const Range<uint8_t>& aOutput) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (aFormat != gfx::SurfaceFormat::B8G8R8A8) {
    return false;
  }
  auto frame = mRoot->Snapshot(aSize);
  if (!frame || aOutput.length() < frame->ByteLength()) {
    return false;
  }
  memcpy(&aOutput[0], frame->Data(), frame->ByteLength());
  return true;
}

already_AddRefed<profiler_screenshots::RenderSource>
NativeLayerRootSnapshotterAndroid::GetWindowContents(
    const gfx::IntSize& aSize) {
  auto frame = mRoot->Snapshot(aSize);
  if (!frame) {
    return nullptr;
  }
  RefPtr<profiler_screenshots::RenderSource> source =
      new AndroidSnapshotRenderSource(std::move(frame));
  return source.forget();
}

already_AddRefed<profiler_screenshots::DownscaleTarget>
NativeLayerRootSnapshotterAndroid::CreateDownscaleTarget(
    const gfx::IntSize& aSize) {
  if (aSize.IsEmpty() || aSize.width > INT32_MAX / 4) {
    return nullptr;
  }
  RefPtr<profiler_screenshots::DownscaleTarget> target =
      new AndroidSnapshotDownscaleTarget(aSize);
  return target.forget();
}

already_AddRefed<profiler_screenshots::AsyncReadbackBuffer>
NativeLayerRootSnapshotterAndroid::CreateAsyncReadbackBuffer(
    const gfx::IntSize& aSize) {
  if (aSize.IsEmpty() || aSize.width > INT32_MAX / 4) {
    return nullptr;
  }
  RefPtr<profiler_screenshots::AsyncReadbackBuffer> buffer =
      new AndroidSnapshotReadbackBuffer(aSize);
  return buffer.forget();
}
}  // namespace mozilla::layers
