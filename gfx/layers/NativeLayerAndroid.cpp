/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "NativeLayerAndroid.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>

#include "mozilla/Assertions.h"
#include "mozilla/Maybe.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {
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

void NativeLayerRootAndroid::AppendLayer(NativeLayer* aLayer) {
  auto* layer = aLayer->AsNativeLayerAndroid();
  MOZ_RELEASE_ASSERT(layer && layer->mRoot == this);
  if (std::find(mDesired.begin(), mDesired.end(), layer) == mDesired.end()) {
    mDesired.push_back(layer);
  }
}

void NativeLayerRootAndroid::RemoveLayer(NativeLayer* aLayer) {
  auto* layer = aLayer->AsNativeLayerAndroid();
  mDesired.erase(std::remove(mDesired.begin(), mDesired.end(), layer),
                 mDesired.end());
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

bool NativeLayerRootAndroid::Resume(ANativeWindow* aWindow) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mShutdown || !aWindow ||
      !AndroidSurfaceControl::SupportsLayerGeometry()) {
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
  mSubmission = std::make_unique<AndroidSurfaceControlSubmission>(3);
  mFailed = false;
  for (auto* layer : mLayers) {
    if (!layer->InitControls(mRootSurface)) {
      Pause();
      return false;
    }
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
      if (layer->mBufferControl) {
        tx->SetBuffer(layer->mBufferControl, nullptr, UniqueFileHandle());
      }
      if (layer->mClipControl) {
        tx->SetVisibility(layer->mClipControl, false);
        tx->SetParent(layer->mClipControl, nullptr);
      }
    }
    layer->ResetControls();
  }
  if (tx) {
    tx->SetVisibility(mRootSurface, false);
    tx->SetParent(mRootSurface, nullptr);
    tx->Apply();
  }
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
  std::vector<bool> hasNewContent;
  std::vector<gfx::IntRect> displayRects;
  std::vector<NativeLayerAndroid::Geometry> geometries;
  std::vector<RefPtr<NativeLayerAndroid>> removed;
  for (auto& layer : mCommitted) {
    if (std::find(mDesired.begin(), mDesired.end(), layer) == mDesired.end()) {
      removed.push_back(layer);
      updates.push_back({layer->mBufferControl, nullptr});
    }
  }
  for (auto& layer : mDesired) {
    if (!layer->mClipControl || !layer->mBufferControl) {
      mFailed = true;
      return false;
    }
    if (layer->mHandler->FrontSurface()) {
      layer->mPending = layer->mHandler->TakeFrontSurface();
    }
    const auto rect =
        layer->mPending ? layer->mPending->DisplayRect() : layer->mDisplayRect;
    displayRects.push_back(rect);
    hasNewContent.push_back(bool(layer->mPending));
    const auto geometry = layer->ComputeGeometry();
    if (!geometry) {
      mFailed = true;
      return false;
    }
    geometries.push_back(*geometry);
  }
  for (auto& layer : mDesired) {
    if (layer->mPending) {
      updates.push_back({layer->mBufferControl, std::move(layer->mPending)});
    }
  }
  const auto result = mSubmission->Submit(updates, [&](auto& tx) {
    tx.SetVisibility(mRootSurface, true);
    for (auto& layer : removed) {
      tx.SetVisibility(layer->mClipControl, false);
      tx.SetParent(layer->mClipControl, nullptr);
    }
    for (size_t i = 0; i < mDesired.size(); ++i) {
      mDesired[i]->Configure(tx, int32_t(i), displayRects[i], geometries[i]);
    }
  });
  if (result != AndroidSurfaceControlSubmission::Result::Submitted) {
    mFailed = true;
    return false;
  }
  for (auto& layer : removed) {
    layer->mDisplayRect = {};
  }
  for (size_t i = 0; i < mDesired.size(); ++i) {
    if (hasNewContent[i]) {
      mDesired[i]->mDisplayRect = displayRects[i];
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
    if (mClipControl) {
      auto tx = AndroidSurfaceControl::Transaction::Create();
      if (tx) {
        tx->SetVisibility(mClipControl, false);
        tx->SetParent(mClipControl, nullptr);
        tx->Apply();
      }
    }
    mRoot->mLayers.erase(this);
  }
}

bool NativeLayerAndroid::InitControls(AndroidSurfaceControl::Surface* aParent) {
  mClipControl = AndroidSurfaceControl::Surface::Create(aParent);
  mBufferControl = mClipControl
                       ? AndroidSurfaceControl::Surface::Create(mClipControl)
                       : nullptr;
  if (!mClipControl || !mBufferControl) {
    return false;
  }
  mHandler = std::make_unique<NativeLayerAndroidSurfaceHandler>(mSize, mPool);
  return true;
}

void NativeLayerAndroid::ResetControls() {
  mDrawing = false;
  mPending = nullptr;
  mHandler = nullptr;
  mBufferControl = nullptr;
  mClipControl = nullptr;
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

struct NativeLayerAndroid::Geometry {
  gfx::IntRect mClip;
  gfx::IntPoint mBufferPosition;
  float mScaleX;
  float mScaleY;
  int32_t mBufferTransform;
};

Maybe<NativeLayerAndroid::Geometry> NativeLayerAndroid::ComputeGeometry()
    const {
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
  auto valid = [](double v) {
    return std::isfinite(v) && v > std::numeric_limits<int32_t>::min() &&
           v < std::numeric_limits<int32_t>::max();
  };
  if (!valid(x) || !valid(y) || !valid(x + std::abs(m._11) * mSize.width) ||
      !valid(y + std::abs(m._22) * mSize.height)) {
    return Nothing();
  }
  const double left = std::floor(x), top = std::floor(y);
  const double width = std::ceil(x + std::abs(m._11) * mSize.width) - left;
  const double height = std::ceil(y + std::abs(m._22) * mSize.height) - top;
  if (!valid(width) || !valid(height)) {
    return Nothing();
  }
  const gfx::IntRect clip = mClip.valueOr(gfx::IntRect(
      int32_t(left), int32_t(top), int32_t(width), int32_t(height)));
  const int64_t px = int64_t(std::llround(x)) - clip.x;
  const int64_t py = int64_t(std::llround(y)) - clip.y;
  if (px < INT32_MIN || px > INT32_MAX || py < INT32_MIN || py > INT32_MAX) {
    return Nothing();
  }
  const int32_t transform =
      (m._11 < 0 ? ANATIVEWINDOW_TRANSFORM_MIRROR_HORIZONTAL : 0) ^
      ((m._22 < 0) != mFlipped ? ANATIVEWINDOW_TRANSFORM_MIRROR_VERTICAL : 0);
  return Some(Geometry{clip, gfx::IntPoint(int32_t(px), int32_t(py)),
                       std::abs(m._11), std::abs(m._22), transform});
}

void NativeLayerAndroid::Configure(AndroidSurfaceControl::Transaction& aTx,
                                   int32_t aOrder, const gfx::IntRect& aDisplay,
                                   const Geometry& aGeometry) {
  aTx.SetParent(mClipControl, mRoot->mRootSurface);
  aTx.SetZOrder(mClipControl, aOrder);
  const auto& clip = aGeometry.mClip;
  const bool visible = !clip.IsEmpty() && !aDisplay.IsEmpty();
  aTx.SetVisibility(mClipControl, visible);
  aTx.SetVisibility(mBufferControl, visible);
  if (!visible) {
    return;
  }
  aTx.SetPosition(mClipControl, clip.x, clip.y);
  aTx.SetCrop(mClipControl, gfx::IntRect(0, 0, clip.width, clip.height));
  aTx.SetPosition(mBufferControl, aGeometry.mBufferPosition.x,
                  aGeometry.mBufferPosition.y);
  aTx.SetScale(mBufferControl, aGeometry.mScaleX, aGeometry.mScaleY);
  aTx.SetBufferTransform(mBufferControl, aGeometry.mBufferTransform);
  aTx.SetCrop(mBufferControl, aDisplay);
  aTx.SetOpaque(mBufferControl, mOpaque);
  aTx.SetDamageRect(mBufferControl, gfx::IntRect(gfx::IntPoint(), mSize));
}
}  // namespace mozilla::layers
