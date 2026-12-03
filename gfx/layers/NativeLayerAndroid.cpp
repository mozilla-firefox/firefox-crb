/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
#include "NativeLayerAndroid.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>

#include "GLContext.h"
#include "ScopedGLHelpers.h"
#include "mozilla/Assertions.h"
#include "mozilla/Maybe.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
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
  mSnapshotLayers.clear();
  mSnapshotAvailable = false;
  CancelFrame();
  // Teardown deliberately bypasses retirement: every checkout is discarded by
  // Shutdown, so none can be recycled before these untracked clears complete.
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
    if (tx && layer->mBufferControl) {
      tx->SetBuffer(layer->mBufferControl, nullptr, UniqueFileHandle());
    }
    if (tx && layer->mClipControl) {
      tx->SetVisibility(layer->mClipControl, false);
      tx->SetParent(layer->mClipControl, nullptr);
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
  std::vector<NativeLayerAndroid*> newContent;
  std::vector<gfx::IntRect> displayRects;
  std::vector<AndroidSnapshotLayer> snapshotLayers;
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
    if (layer->mHandler && layer->mHandler->FrontSurface()) {
      layer->mPending = layer->mHandler->TakeFrontSurface();
    }
    const auto rect =
        layer->mPending ? layer->mPending->DisplayRect() : layer->mDisplayRect;
    displayRects.push_back(rect);
    AndroidSnapshotLayer snapshot;
    if (!layer->Configure(nullptr, 0, rect, &snapshot)) {
      mFailed = true;
      return false;
    }
    snapshotLayers.push_back(std::move(snapshot));
  }
  for (auto& layer : mDesired) {
    if (layer->mPending) {
      newContent.push_back(layer);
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
      mDesired[i]->Configure(&tx, int32_t(i), displayRects[i]);
    }
  });
  if (result != AndroidSurfaceControlSubmission::Result::Submitted) {
    for (size_t i = 0; i < newContent.size(); ++i) {
      newContent[i]->mPending = std::move(updates[removed.size() + i].mSurface);
    }
    mFailed |= result == AndroidSurfaceControlSubmission::Result::Failed;
    return false;
  }
  for (auto& layer : removed) {
    layer->mHasContent = false;
    layer->mDisplayRect = {};
  }
  for (size_t i = 0; i < mDesired.size(); ++i) {
    if (std::find(newContent.begin(), newContent.end(), mDesired[i].get()) !=
        newContent.end()) {
      mDesired[i]->mHasContent = true;
      mDesired[i]->mDisplayRect = displayRects[i];
    }
  }
  mCommitted = mDesired;
  mSnapshotLayers = std::move(snapshotLayers);
  mSnapshotAvailable = true;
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
  mHasContent = false;
  mDisplayRect = {};
}

Maybe<GLuint> NativeLayerAndroid::NextSurfaceAsFramebuffer(
    const gfx::IntRect& aRect, const gfx::IntRegion& aRegion, bool aDepth) {
  if (!mRoot || mRoot->IsPaused() || mRoot->HasFailed() || !mHandler) {
    return Nothing();
  }
  const gfx::IntRect bounds(gfx::IntPoint(), mSize);
  Maybe<GLuint> sourceFB;
  if (aRegion != gfx::IntRegion(bounds)) {
    // Only committed full-buffer contents can seed a partial update. Pending
    // ready surfaces have not yet entered the submission lifetime tracker.
    auto* source =
        mRoot->mSubmission->CurrentBuffer(mBufferControl->GetNativeSurface());
    if (mPending || mHandler->FrontSurface() || mDisplayRect != bounds ||
        !source) {
      mRoot->mFailed = true;
      return Nothing();
    }
    sourceFB = mPool->GetFramebufferForBuffer(source, false);
    if (!sourceFB || !mRoot->mSubmission->BeginBufferRead(
                         mBufferControl->GetNativeSurface())) {
      mRoot->mFailed = true;
      return Nothing();
    }
    mCopyReadPending = true;
  }
  auto result =
      mHandler->NextSurfaceAsFramebuffer(aRect, aRegion, aDepth, sourceFB);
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
  const bool ready = mHandler->NotifySurfaceReady();
  if (!ready && mRoot) {
    mRoot->mFailed = true;
  }
  if (ready && mCopyReadPending && mRoot) {
    auto fence = mHandler->FrontSurface()->DuplicateAcquireFence();
    if (!mRoot->mSubmission->EndBufferRead(mBufferControl->GetNativeSurface(),
                                           std::move(fence))) {
      mRoot->mFailed = true;
    }
  }
  mCopyReadPending = false;
}

void NativeLayerAndroid::CancelDrawing() {
  mDrawing = false;
  // A copy without an exported fence remains marked non-recyclable in the
  // submission tracker, even if this draw is canceled before
  // NotifySurfaceReady.
  mCopyReadPending = false;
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

bool NativeLayerAndroid::Configure(AndroidSurfaceControl::Transaction* aTx,
                                   int32_t aOrder, const gfx::IntRect& aDisplay,
                                   AndroidSnapshotLayer* aSnapshot) {
  if (!mTransform.Is2D()) {
    return false;
  }
  const auto m = mTransform.As2D();
  if (m._12 != 0 || m._21 != 0 || !std::isfinite(m._11) ||
      !std::isfinite(m._22) || m._11 == 0 || m._22 == 0) {
    return false;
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
    return false;
  }
  const double left = std::floor(x), top = std::floor(y);
  const double width = std::ceil(x + std::abs(m._11) * mSize.width) - left;
  const double height = std::ceil(y + std::abs(m._22) * mSize.height) - top;
  if (!valid(width) || !valid(height)) {
    return false;
  }
  const gfx::IntRect clip = mClip.valueOr(gfx::IntRect(
      int32_t(left), int32_t(top), int32_t(width), int32_t(height)));
  const int64_t px = int64_t(std::llround(x)) - clip.x;
  const int64_t py = int64_t(std::llround(y)) - clip.y;
  if (px < INT32_MIN || px > INT32_MAX || py < INT32_MIN || py > INT32_MAX) {
    return false;
  }
  if (aSnapshot) {
    aSnapshot->mControl = mBufferControl;
    aSnapshot->mPool = mPool;
    aSnapshot->mSize = mSize;
    aSnapshot->mDisplay = aDisplay;
    aSnapshot->mClip = clip;
    aSnapshot->mScaleX = m._11;
    aSnapshot->mScaleY = mFlipped ? -m._22 : m._22;
    aSnapshot->mOffsetX =
        std::llround(x) +
        (m._11 < 0 ? std::abs(double(m._11)) * mSize.width : 0);
    aSnapshot->mOffsetY =
        std::llround(y) + (((m._22 < 0) != mFlipped)
                               ? std::abs(double(m._22)) * mSize.height
                               : 0);
    aSnapshot->mOpaque = mOpaque;
  }
  if (!aTx) {
    return true;
  }
  auto& tx = *aTx;
  tx.SetParent(mClipControl, mRoot->mRootSurface);
  tx.SetZOrder(mClipControl, aOrder);
  const bool visible = !clip.IsEmpty() && !aDisplay.IsEmpty();
  tx.SetVisibility(mClipControl, visible);
  tx.SetVisibility(mBufferControl, visible);
  if (!visible) {
    return true;
  }
  tx.SetPosition(mClipControl, clip.x, clip.y);
  tx.SetCrop(mClipControl, gfx::IntRect(0, 0, clip.width, clip.height));
  tx.SetPosition(mBufferControl, int32_t(px), int32_t(py));
  tx.SetScale(mBufferControl, std::abs(m._11), std::abs(m._22));
  const int32_t transform =
      (m._11 < 0 ? ANATIVEWINDOW_TRANSFORM_MIRROR_HORIZONTAL : 0) ^
      ((m._22 < 0) != mFlipped ? ANATIVEWINDOW_TRANSFORM_MIRROR_VERTICAL : 0);
  tx.SetBufferTransform(mBufferControl, transform);
  tx.SetCrop(mBufferControl, aDisplay);
  tx.SetOpaque(mBufferControl, mOpaque);
  tx.SetDamageRect(mBufferControl, gfx::IntRect(gfx::IntPoint(), mSize));
  return true;
}

UniquePtr<NativeLayerRootSnapshotter>
NativeLayerRootAndroid::CreateSnapshotter() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  MOZ_RELEASE_ASSERT(!mSnapshotterActive);
  mSnapshotterActive = true;
  return std::make_unique<NativeLayerRootSnapshotterAndroid>(this);
}

RefPtr<AndroidSnapshotFrame> NativeLayerRootAndroid::Snapshot(
    const gfx::IntSize& aSize) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (IsPaused() || !mSnapshotAvailable || HasFailed()) {
    return nullptr;
  }
  auto result = AndroidSnapshotFrame::Create(aSize);
  if (!result) {
    return nullptr;
  }
  for (const auto& layer : mSnapshotLayers) {
    if (layer.mDisplay.IsEmpty() || layer.mClip.IsEmpty()) {
      continue;
    }
    // Partial redraws preserve the rest of the full valid buffer. Do not
    // guess crop/flip semantics for callers with partially valid sources.
    if (layer.mDisplay != gfx::IntRect(gfx::IntPoint(), layer.mSize)) {
      return nullptr;
    }
    auto* buffer =
        mSubmission->CurrentBuffer(layer.mControl->GetNativeSurface());
    if (!buffer || buffer->mSize != layer.mSize) {
      return nullptr;
    }
    auto fbo = layer.mPool->GetFramebufferForBuffer(buffer, false);
    if (!fbo) {
      return nullptr;
    }
    auto* gl = layer.mPool->gl();
    auto source = AndroidSnapshotFrame::Create(layer.mSize);
    if (!source) {
      return nullptr;
    }
    GLenum error;
    Maybe<gl::ScopedBindFramebuffer> bind;
    Maybe<gl::ScopedPackState> pack;
    bool packSet;
    {
      // Check setup before reading: a failed bind or pack reset must not read
      // another framebuffer or use the caller's PBO/row/skip state.
      gl::GLContext::LocalErrorScope scope(*gl);
      bind.emplace(gl, *fbo);
      pack.emplace(gl);
      packSet = pack->SetForWidthAndStrideRGBA(layer.mSize.width,
                                               layer.mSize.width * 4);
      error = scope.GetError();
    }
    if (!packSet || error || gl->IsContextLost()) {
      return nullptr;
    }
    {
      gl::GLContext::LocalErrorScope scope(*gl);
      // Same-context ordering covers producer writes. The synchronous read
      // completes before this render-thread borrow can be returned/recycled.
      gl->fReadPixels(0, 0, layer.mSize.width, layer.mSize.height,
                      LOCAL_GL_RGBA, LOCAL_GL_UNSIGNED_BYTE,
                      source->mData.get());
      // Include state restoration in this phase's error check.
      pack.reset();
      bind.reset();
      error = scope.GetError();
    }
    if (error || gl->IsContextLost()) {
      return nullptr;
    }
    for (size_t p = 0; p < source->ByteLength(); p += 4) {
      std::swap(source->mData[p], source->mData[p + 2]);
      if (layer.mOpaque) {
        source->mData[p + 3] = 255;
      }
    }
    if (!AndroidSnapshotFrame::Composite(*result, *source, layer)) {
      return nullptr;
    }
  }
  return result;
}
}  // namespace mozilla::layers
