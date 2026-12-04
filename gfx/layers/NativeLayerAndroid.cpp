/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "NativeLayerAndroid.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <tuple>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Maybe.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {
struct NativeLayerAndroid::Geometry {
  // Empty if nothing of the layer is visible.
  gfx::IntRect mDestination;
  gfx::IntRect mSource;
  int32_t mTransform = 0;
};

NativeLayerRootAndroid::NativeLayerRootAndroid() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
}

NativeLayerRootAndroid::~NativeLayerRootAndroid() {
  Shutdown();
  if (mWindow) {
    ANativeWindow_release(mWindow);
  }
}

bool NativeLayerRootAndroid::HasFailed() {
  if (mSubmission) {
    mSubmission->Poll();
    mFailed |= mSubmission->HasFailed();
  }
  return mFailed;
}

bool NativeLayerRootAndroid::CanDraw() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  return !mShutdown && !IsPaused() && !HasFailed() && mSubmission->CanSubmit();
}

already_AddRefed<NativeLayer> NativeLayerRootAndroid::CreateLayer(
    const gfx::IntSize& aSize, bool aOpaque, SurfacePoolHandle* aPool) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  auto* pool = aPool ? aPool->AsSurfacePoolHandleAndroid() : nullptr;
  if (mShutdown || aSize.IsEmpty() || !pool) {
    mFailed = true;
    return nullptr;
  }
  RefPtr<NativeLayerAndroid> layer =
      new NativeLayerAndroid(this, aSize, aOpaque, pool);
  mLayers.insert(layer);
  if (mRootSurface && !layer->InitControls(mRootSurface)) {
    mFailed = true;
  }
  RefPtr<NativeLayer> result = layer;
  return result.forget();
}

already_AddRefed<NativeLayer>
NativeLayerRootAndroid::CreateLayerForExternalTexture(bool) {
  mFailed = true;
  return nullptr;
}

void NativeLayerRootAndroid::AppendLayer(NativeLayer*) {
  MOZ_ASSERT_UNREACHABLE("Layers are set with SetLayers()");
  mFailed = true;
}

void NativeLayerRootAndroid::RemoveLayer(NativeLayer*) {
  MOZ_ASSERT_UNREACHABLE("Layers are set with SetLayers()");
  mFailed = true;
}

void NativeLayerRootAndroid::SetLayers(
    const nsTArray<RefPtr<NativeLayer>>& aLayers) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mShutdown) {
    return;
  }
  std::vector<RefPtr<NativeLayerAndroid>> desired;
  std::unordered_set<NativeLayerAndroid*> seen;
  for (auto& item : aLayers) {
    auto* layer = item->AsNativeLayerAndroid();
    MOZ_RELEASE_ASSERT(layer && layer->mRoot == this &&
                       seen.insert(layer).second);
    desired.push_back(layer);
  }
  mDesired = std::move(desired);
}

void NativeLayerRootAndroid::SetClearColor(const gfx::DeviceColor& aColor) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  mClearColor = Some(aColor);
  if (!IsPaused() && !ApplyClearColor()) {
    mFailed = true;
  }
}

bool NativeLayerRootAndroid::ApplyClearColor() {
  const gfx::IntRect bounds(0, 0, ANativeWindow_getWidth(mWindow),
                            ANativeWindow_getHeight(mWindow));
  if (!mClearColor || bounds.IsEmpty()) {
    return true;
  }
  if (!mClearColorSurface) {
    mClearColorSurface = AndroidSurfaceControl::Surface::Create(mRootSurface);
  }
  auto tx = mClearColorSurface ? AndroidSurfaceControl::Transaction::Create()
                               : Nothing();
  if (!tx) {
    return false;
  }
  // A buffer is used instead of a SurfaceControl color layer, because the
  // emulator's HWC does not display the latter.
  constexpr int32_t kSize = 16;
  RefPtr<AndroidHardwareBuffer> buffer = AndroidHardwareBuffer::Create(
      gfx::IntSize(kSize, kSize), gfx::SurfaceFormat::R8G8B8A8,
      AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN |
          AHARDWAREBUFFER_USAGE_GPU_SAMPLED_IMAGE |
          AHARDWAREBUFFER_USAGE_COMPOSER_OVERLAY);
  void* data = nullptr;
  if (!buffer ||
      buffer->Lock(AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN, nullptr, &data) !=
          0 ||
      !data) {
    return false;
  }
  auto toByte = [](float aValue) {
    return uint8_t(std::clamp(aValue, 0.0f, 1.0f) * 255.0f + 0.5f);
  };
  const float alpha = std::clamp(mClearColor->a, 0.0f, 1.0f);
  const uint32_t pixel =
      toByte(mClearColor->r * alpha) | (toByte(mClearColor->g * alpha) << 8) |
      (toByte(mClearColor->b * alpha) << 16) | (toByte(alpha) << 24);
  for (int32_t y = 0; y < kSize; ++y) {
    auto* row = reinterpret_cast<uint32_t*>(static_cast<uint8_t*>(data) +
                                            size_t(y) * buffer->mStride * 4);
    std::fill(row, row + kSize, pixel);
  }
  if (buffer->Unlock() != 0) {
    return false;
  }
  tx->SetZOrder(mClearColorSurface, -1);
  tx->SetBuffer(mClearColorSurface, buffer->GetNativeBuffer(),
                buffer->GetAndResetAcquireFence());
  tx->SetGeometry(mClearColorSurface, gfx::IntRect(0, 0, kSize, kSize), bounds,
                  0);
  tx->SetOpaque(mClearColorSurface, alpha == 1.0f);
  tx->SetSrgbDataSpace(mClearColorSurface);
  tx->SetVisibility(mClearColorSurface, true);
  tx->SetVisibility(mRootSurface, true);
  tx->Apply();
  return true;
}

bool NativeLayerRootAndroid::Resume(ANativeWindow* aWindow) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mShutdown || !aWindow) {
    return false;
  }
  Pause();
  if (mRootSurface) {
    return false;
  }
  mRootSurface = AndroidSurfaceControl::Surface::Create(aWindow);
  if (!mRootSurface) {
    return false;
  }
  ANativeWindow_acquire(aWindow);
  mWindow = aWindow;
  mSubmission = std::make_unique<AndroidSurfaceControlSubmission>();
  mFailed = false;
  for (auto* layer : mLayers) {
    if (!layer->InitControls(mRootSurface)) {
      Pause();
      return false;
    }
  }
  if (!ApplyClearColor()) {
    Pause();
    return false;
  }
  mPaused = false;
  return true;
}

void NativeLayerRootAndroid::Pause() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  mPaused = true;
  CancelFrame();
  auto tx =
      mRootSurface ? AndroidSurfaceControl::Transaction::Create() : Nothing();
  if (mRootSurface && !tx) {
    mFailed = true;
    if (mSubmission) {
      mSubmission->Shutdown();
    }
    return;
  }
  for (auto* layer : mLayers) {
    if (tx) {
      if (layer->mSurface) {
        tx->SetBuffer(layer->mSurface, nullptr, UniqueFileHandle());
        tx->SetParent(layer->mSurface, nullptr);
      }
    }
    layer->ResetControls();
  }
  if (tx) {
    if (mClearColorSurface) {
      tx->SetParent(mClearColorSurface, nullptr);
    }
    tx->SetParent(mRootSurface, nullptr);
    tx->Apply();
  }
  mClearColorSurface = nullptr;
  if (mSubmission) {
    mSubmission->Shutdown();
  }
  mSubmission = nullptr;
  mCommitted.clear();
  mRootSurface = nullptr;
  if (mWindow) {
    ANativeWindow_release(mWindow);
    mWindow = nullptr;
  }
}

void NativeLayerRootAndroid::Shutdown() {
  if (mShutdown) {
    return;
  }
  Pause();
  mShutdown = true;
  for (auto* layer : mLayers) {
    layer->mRoot = nullptr;
  }
  mLayers.clear();
  mDesired.clear();
  mCommitted.clear();
}

void NativeLayerRootAndroid::CancelFrame() {
  for (auto* layer : mLayers) {
    layer->CancelDrawing();
  }
}

bool NativeLayerRootAndroid::CommitToScreen() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (!CanDraw()) {
    return false;
  }
  std::vector<AndroidSurfaceControlSubmission::Update> updates;
  struct LayerFrame {
    NativeLayerAndroid::Geometry mGeometry;
    gfx::IntRect mDisplayRect;
    bool mHasNewContent;
  };
  std::vector<LayerFrame> frames;
  std::vector<RefPtr<NativeLayerAndroid>> removed;
  for (auto& layer : mCommitted) {
    if (std::find(mDesired.begin(), mDesired.end(), layer) == mDesired.end()) {
      removed.push_back(layer);
      updates.push_back({layer->mSurface, nullptr});
    }
  }
  for (auto& layer : mDesired) {
    if (!layer->mSurface) {
      mFailed = true;
      return false;
    }
    if (layer->mHandler->FrontSurface()) {
      layer->mPending = layer->mHandler->TakeFrontSurface();
    }
    const auto displayRect =
        layer->mPending ? layer->mPending->DisplayRect() : layer->mDisplayRect;
    const auto geometry = layer->ComputeGeometry(displayRect);
    if (!geometry) {
      mFailed = true;
      return false;
    }
    frames.push_back({*geometry, displayRect, bool(layer->mPending)});
  }
  for (auto& layer : mDesired) {
    if (layer->mPending) {
      updates.push_back({layer->mSurface, std::move(layer->mPending)});
    }
  }
  const bool submitted = mSubmission->Submit(updates, [&](auto& tx) {
    tx.SetVisibility(mRootSurface, true);
    for (auto& layer : removed) {
      tx.SetParent(layer->mSurface, nullptr);
    }
    for (size_t i = 0; i < mDesired.size(); ++i) {
      mDesired[i]->Configure(tx, int32_t(i), frames[i].mGeometry);
    }
  });
  if (!submitted) {
    mFailed = true;
    return false;
  }
  for (auto& layer : removed) {
    layer->mDisplayRect = {};
  }
  for (size_t i = 0; i < mDesired.size(); ++i) {
    if (frames[i].mHasNewContent) {
      mDesired[i]->mDisplayRect = frames[i].mDisplayRect;
    }
  }
  mCommitted = mDesired;
  return true;
}

NativeLayerAndroid::NativeLayerAndroid(NativeLayerRootAndroid* aRoot,
                                       const gfx::IntSize& aSize, bool aOpaque,
                                       SurfacePoolHandleAndroid* aPool)
    : mRoot(aRoot), mSize(aSize), mOpaque(aOpaque), mPool(aPool) {}

NativeLayerAndroid::~NativeLayerAndroid() {
  if (mRoot) {
    if (mSurface) {
      auto tx = AndroidSurfaceControl::Transaction::Create();
      if (tx) {
        tx->SetParent(mSurface, nullptr);
        tx->Apply();
      }
    }
    mRoot->mLayers.erase(this);
  }
}

bool NativeLayerAndroid::InitControls(AndroidSurfaceControl::Surface* aParent) {
  mSurface = AndroidSurfaceControl::Surface::Create(aParent);
  if (!mSurface) {
    return false;
  }
  mHandler = std::make_unique<NativeLayerAndroidSurfaceHandler>(mSize, mPool);
  return true;
}

void NativeLayerAndroid::ResetControls() {
  mDrawing = false;
  mPending = nullptr;
  mHandler = nullptr;
  mSurface = nullptr;
  mDisplayRect = {};
}

Maybe<GLuint> NativeLayerAndroid::NextSurfaceAsFramebuffer(
    const gfx::IntRect& aRect, const gfx::IntRegion& aRegion, bool aDepth) {
  if (!mRoot || mRoot->IsPaused() || mRoot->HasFailed() || !mHandler) {
    return Nothing();
  }
  if (aRegion != gfx::IntRegion(gfx::IntRect(gfx::IntPoint(), mSize))) {
    mRoot->mFailed = true;
    return Nothing();
  }
  auto result = mHandler->NextSurfaceAsFramebuffer(aRect, aDepth);
  mDrawing = result.isSome();
  if (!result) {
    mRoot->mFailed = true;
  }
  return result;
}

void NativeLayerAndroid::NotifySurfaceReady() {
  if (!mDrawing || !mHandler) {
    return;
  }
  mDrawing = false;
  if (!mHandler->NotifySurfaceReady() && mRoot) {
    mRoot->mFailed = true;
  }
}

void NativeLayerAndroid::CancelDrawing() {
  mDrawing = false;
  if (mHandler) {
    mHandler->DiscardInProgressSurface();
    auto unused = mHandler->TakeFrontSurface();
  }
  mPending = nullptr;
}

void NativeLayerAndroid::DiscardBackbuffers() {
  if (!mDrawing) {
    CancelDrawing();
  }
}

void NativeLayerAndroid::AttachExternalImage(wr::RenderTextureHost*) {
  if (mRoot) {
    mRoot->mFailed = true;
  }
}

Maybe<NativeLayerAndroid::Geometry> NativeLayerAndroid::ComputeGeometry(
    const gfx::IntRect& aDisplay) const {
  if (!mTransform.Is2D()) {
    return Nothing();
  }
  const auto m = mTransform.As2D();
  if (m._12 != 0 || m._21 != 0 || !std::isfinite(m._11) ||
      !std::isfinite(m._22) || m._11 == 0 || m._22 == 0) {
    return Nothing();
  }
  const double x =
      m._31 + m._11 * (double(mPosition.x) + (m._11 < 0 ? mSize.width : 0));
  const double y =
      m._32 + m._22 * (double(mPosition.y) + (m._22 < 0 ? mSize.height : 0));
  const double right = x + std::abs(m._11) * aDisplay.width;
  const double bottom = y + std::abs(m._22) * aDisplay.height;
  auto valid = [](double v) {
    return std::isfinite(v) && v > std::numeric_limits<int32_t>::min() &&
           v < std::numeric_limits<int32_t>::max();
  };
  const double left = std::floor(x), top = std::floor(y);
  if (!valid(x) || !valid(y) || !valid(right) || !valid(bottom) ||
      !valid(std::ceil(right) - left) || !valid(std::ceil(bottom) - top)) {
    return Nothing();
  }
  const gfx::IntRect destination(int32_t(left), int32_t(top),
                                 int32_t(std::ceil(right) - left),
                                 int32_t(std::ceil(bottom) - top));
  const gfx::IntRect visible =
      mClip ? destination.Intersect(*mClip) : destination;
  if (visible.IsEmpty()) {
    return Some(Geometry{});
  }

  // Map the clipped destination back to the part of the display rect that it
  // shows. The buffer transform mirrors the source within the destination.
  const bool mirrorX = m._11 < 0;
  const bool mirrorY = (m._22 < 0) != mFlipped;
  auto crop = [](int32_t aSourceStart, int32_t aSourceLength,
                 int32_t aDestStart, int32_t aDestLength, int32_t aVisibleStart,
                 int32_t aVisibleLength, bool aMirror) {
    double from = (double(aVisibleStart) - aDestStart) / aDestLength;
    double to =
        (double(aVisibleStart) + aVisibleLength - aDestStart) / aDestLength;
    if (aMirror) {
      std::tie(from, to) = std::pair(1 - to, 1 - from);
    }
    const int32_t start = std::max(
        aSourceStart, int32_t(std::floor(aSourceStart + from * aSourceLength)));
    const int32_t end =
        std::min(aSourceStart + aSourceLength,
                 int32_t(std::ceil(aSourceStart + to * aSourceLength)));
    return std::pair(start, end);
  };
  const auto [sourceLeft, sourceRight] =
      crop(aDisplay.x, aDisplay.width, destination.x, destination.width,
           visible.x, visible.width, mirrorX);
  const auto [sourceTop, sourceBottom] =
      crop(aDisplay.y, aDisplay.height, destination.y, destination.height,
           visible.y, visible.height, mirrorY);
  const gfx::IntRect source(sourceLeft, sourceTop, sourceRight - sourceLeft,
                            sourceBottom - sourceTop);
  if (source.IsEmpty()) {
    return Some(Geometry{});
  }
  return Some(
      Geometry{visible, source,
               (mirrorX ? ANATIVEWINDOW_TRANSFORM_MIRROR_HORIZONTAL : 0) |
                   (mirrorY ? ANATIVEWINDOW_TRANSFORM_MIRROR_VERTICAL : 0)});
}

void NativeLayerAndroid::Configure(AndroidSurfaceControl::Transaction& aTx,
                                   int32_t aOrder, const Geometry& aGeometry) {
  aTx.SetParent(mSurface, mRoot->mRootSurface);
  aTx.SetZOrder(mSurface, aOrder);
  const bool visible = !aGeometry.mDestination.IsEmpty();
  aTx.SetVisibility(mSurface, visible);
  if (!visible) {
    return;
  }
  aTx.SetGeometry(mSurface, aGeometry.mSource, aGeometry.mDestination,
                  aGeometry.mTransform);
  aTx.SetOpaque(mSurface, mOpaque);
  aTx.SetSrgbDataSpace(mSurface);
  aTx.SetDamageRect(mSurface, gfx::IntRect(gfx::IntPoint(), mSize));
}
}  // namespace mozilla::layers
