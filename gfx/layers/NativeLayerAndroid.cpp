/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "NativeLayerAndroid.h"

#include <android/hardware_buffer.h>
#include <android/native_window_jni.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <tuple>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Maybe.h"
#include "mozilla/jni/Utils.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla::layers {

namespace {

// ASurfaceTransaction_setColor() does not work on some devices, such as the
// emulator, so a solid color is presented as a stretched 1x1 buffer instead.
// The caller owns the returned buffer.
AHardwareBuffer* CreateSolidColorBuffer(const gfx::DeviceColor& aColor) {
  AHardwareBuffer_Desc desc = {};
  desc.width = 1;
  desc.height = 1;
  desc.layers = 1;
  desc.format = AHARDWAREBUFFER_FORMAT_R8G8B8A8_UNORM;
  desc.usage = AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN |
               AHARDWAREBUFFER_USAGE_GPU_SAMPLED_IMAGE |
               AHARDWAREBUFFER_USAGE_COMPOSER_OVERLAY;
  AHardwareBuffer* buffer = nullptr;
  if (AHardwareBuffer_allocate(&desc, &buffer) != 0 || !buffer) {
    return nullptr;
  }
  void* data = nullptr;
  if (AHardwareBuffer_lock(buffer, AHARDWAREBUFFER_USAGE_CPU_WRITE_OFTEN, -1,
                           nullptr, &data) != 0 ||
      !data) {
    AHardwareBuffer_release(buffer);
    return nullptr;
  }
  auto toByte = [](float aValue) {
    return uint8_t(std::clamp(aValue, 0.0f, 1.0f) * 255.0f + 0.5f);
  };
  // The buffer holds premultiplied alpha.
  const float alpha = std::clamp(aColor.a, 0.0f, 1.0f);
  uint8_t* pixel = static_cast<uint8_t*>(data);
  pixel[0] = toByte(aColor.r * alpha);
  pixel[1] = toByte(aColor.g * alpha);
  pixel[2] = toByte(aColor.b * alpha);
  pixel[3] = toByte(alpha);
  if (AHardwareBuffer_unlock(buffer, nullptr) != 0) {
    AHardwareBuffer_release(buffer);
    return nullptr;
  }
  return buffer;
}

}  // namespace

struct NativeLayerAndroid::Geometry {
  // Empty if nothing of the layer is visible.
  gfx::IntRect mDestination;
  gfx::IntRect mSource;
  // ANATIVEWINDOW_TRANSFORM_* flags.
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
  if (mSubmitter) {
    mSubmitter->Poll();
    mFailed |= mSubmitter->HasFailed();
  }
  return mFailed;
}

bool NativeLayerRootAndroid::CanDraw() {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  return !mShutdown && !IsPaused() && !HasFailed() && mSubmitter->CanSubmit();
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
  // While paused there is no root control yet; Resume() creates the layer's
  // controls instead.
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
  // Only layers of this root are accepted, each at most once. The order of
  // aLayers is the stacking order, bottom to top.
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
  // While paused the color is applied by the next Resume().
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
    if (!mClearColorSurface) {
      return false;
    }
  }
  AHardwareBuffer* buffer = CreateSolidColorBuffer(*mClearColor);
  if (!buffer) {
    return false;
  }
  auto tx = AndroidSurfaceControl::Transaction::Create();
  if (!tx) {
    AHardwareBuffer_release(buffer);
    return false;
  }
  // A control showing the 1x1 buffer stretched over the window, below all
  // layers (which start at z-order 0).
  tx->SetZOrder(mClearColorSurface, -1);
  tx->SetBuffer(mClearColorSurface, buffer, UniqueFileHandle());
  tx->SetGeometry(mClearColorSurface, gfx::IntRect(0, 0, 1, 1), bounds, 0);
  tx->SetOpaque(mClearColorSurface, mClearColor->a >= 1.0f);
  tx->SetSrgbDataSpace(mClearColorSurface);
  tx->SetVisibility(mClearColorSurface, true);
  tx->SetVisibility(mRootSurface, true);
  tx->Apply();
  // The transaction holds its own reference to the buffer.
  AHardwareBuffer_release(buffer);
  return true;
}

bool NativeLayerRootAndroid::Resume(jobject aSurface) {
  MOZ_ASSERT(wr::RenderThread::IsInRenderThread());
  if (mShutdown || !aSurface) {
    return false;
  }
  // Start from a clean state; Pause() drops the controls of any previous
  // window.
  Pause();
  if (mRootSurface) {
    return false;
  }
  ANativeWindow* window =
      ANativeWindow_fromSurface(jni::GetEnvForThread(), aSurface);
  if (!window) {
    return false;
  }
  mRootSurface = AndroidSurfaceControl::Surface::Create(window);
  if (!mRootSurface) {
    ANativeWindow_release(window);
    return false;
  }
  mWindow = window;
  mSubmitter = std::make_unique<AndroidSurfaceControlSubmitter>();
  mFailed = false;
  // Layers survive a pause, but their controls do not: recreate them.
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
  // Without a root control there is nothing to detach, so no transaction is
  // needed.
  auto tx =
      mRootSurface ? AndroidSurfaceControl::Transaction::Create() : Nothing();
  if (mRootSurface && !tx) {
    // The controls cannot be detached. Fail the root and stop submitting, but
    // keep the state as it is.
    mFailed = true;
    if (mSubmitter) {
      mSubmitter->Shutdown();
    }
    return;
  }
  // Release the buffers and detach every control from the window in a single
  // transaction, then drop our references to them.
  for (auto* layer : mLayers) {
    if (tx && layer->mSurface) {
      tx->SetBuffer(layer->mSurface, nullptr, UniqueFileHandle());
      tx->SetParent(layer->mSurface, nullptr);
    }
    layer->ResetControls();
  }
  if (tx) {
    if (mClearColorSurface) {
      tx->SetBuffer(mClearColorSurface, nullptr, UniqueFileHandle());
      tx->SetParent(mClearColorSurface, nullptr);
    }
    tx->SetParent(mRootSurface, nullptr);
    tx->Apply();
  }
  mClearColorSurface = nullptr;
  if (mSubmitter) {
    mSubmitter->Shutdown();
  }
  mSubmitter = nullptr;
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
  // Layers can outlive the root; they must no longer reach it.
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
  // Per-layer state computed up front, so that nothing is modified until we
  // know that the whole frame can be submitted.
  struct LayerFrame {
    NativeLayerAndroid::Geometry mGeometry;
    // The display rect that mGeometry was computed for.
    gfx::IntRect mDisplayRect;
    // True if this commit presents a new surface for the layer.
    bool mHasNewContent;
  };
  std::vector<LayerFrame> frames;
  std::vector<AndroidSurfaceControlSubmitter::Update> updates;

  // Layers that were committed before but are no longer desired. Their
  // buffers are released and they are detached from the root below.
  std::vector<RefPtr<NativeLayerAndroid>> removed;
  for (auto& layer : mCommitted) {
    if (std::find(mDesired.begin(), mDesired.end(), layer) == mDesired.end()) {
      removed.push_back(layer);
      updates.push_back({layer->mSurface, nullptr});
    }
  }

  // Take the newest drawn surface of each desired layer and compute where it
  // goes. A layer without a new surface keeps showing its last one, but its
  // geometry can still change.
  for (auto& layer : mDesired) {
    if (!layer->mSurface) {
      mFailed = true;
      return false;
    }
    if (layer->mProducer->FrontSurface()) {
      layer->mPending = layer->mProducer->TakeFrontSurface();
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

  // Hand the pending surfaces over only now that every layer has passed
  // validation above.
  for (auto& layer : mDesired) {
    if (layer->mPending) {
      updates.push_back({layer->mSurface, std::move(layer->mPending)});
    }
  }

  // The buffers and the geometry of all layers go out in a single transaction.
  // Layers are stacked in the order of mDesired.
  const bool submitted = mSubmitter->Submit(updates, [&](auto& tx) {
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

  // The frame is committed: record what is on screen now.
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
  // Without a root, Shutdown() has already detached the control.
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
  mProducer = std::make_unique<NativeLayerAndroidSurfaceProducer>(mSize, mPool);
  return true;
}

void NativeLayerAndroid::ResetControls() {
  mDrawing = false;
  mPending = nullptr;
  mProducer = nullptr;
  mSurface = nullptr;
  mDisplayRect = {};
}

Maybe<GLuint> NativeLayerAndroid::NextSurfaceAsFramebuffer(
    const gfx::IntRect& aRect, const gfx::IntRegion& aRegion, bool aDepth) {
  if (!mRoot || mRoot->IsPaused() || mRoot->HasFailed() || !mProducer) {
    return Nothing();
  }
  // The whole layer is always re-rendered; partial updates are a failure.
  if (aRegion != gfx::IntRegion(gfx::IntRect(gfx::IntPoint(), mSize))) {
    mRoot->mFailed = true;
    return Nothing();
  }
  auto result = mProducer->NextSurfaceAsFramebuffer(aRect, aDepth);
  mDrawing = result.isSome();
  if (!result) {
    mRoot->mFailed = true;
  }
  return result;
}

void NativeLayerAndroid::NotifySurfaceReady() {
  if (!mDrawing || !mProducer) {
    return;
  }
  mDrawing = false;
  if (!mProducer->NotifySurfaceReady() && mRoot) {
    mRoot->mFailed = true;
  }
}

void NativeLayerAndroid::CancelDrawing() {
  mDrawing = false;
  if (mProducer) {
    // Drop the surface being drawn and the one that is drawn but not yet
    // taken by CommitToScreen().
    mProducer->DiscardInProgressSurface();
    auto unused = mProducer->TakeFrontSurface();
  }
  mPending = nullptr;
}

void NativeLayerAndroid::DiscardBackbuffers() {
  // Never discard a surface that is being drawn to right now.
  if (!mDrawing) {
    CancelDrawing();
  }
}

void NativeLayerAndroid::AttachExternalImage(wr::RenderTextureHost*) {
  if (mRoot) {
    mRoot->mFailed = true;
  }
}

namespace {

bool FitsInInt32(double aValue) {
  return std::isfinite(aValue) &&
         aValue > std::numeric_limits<int32_t>::min() &&
         aValue < std::numeric_limits<int32_t>::max();
}

// Returns the layer's display rect after applying aTransform (a scale, possibly
// negative, plus a translation), snapped outwards to whole pixels. aSize is the
// full layer size, aDisplaySize the size of the displayed part of the buffer.
// Nothing if the result cannot be represented as an int32 rect.
Maybe<gfx::IntRect> ComputeDestination(const gfx::Matrix& aTransform,
                                       const gfx::IntPoint& aPosition,
                                       const gfx::IntSize& aSize,
                                       const gfx::IntSize& aDisplaySize) {
  const double scaleX = aTransform._11;
  const double scaleY = aTransform._22;

  // A negative scale maps the layer's far edge to the near edge of the result,
  // so start from the far edge of the layer in that case.
  const double originX =
      aTransform._31 +
      scaleX * (double(aPosition.x) + (scaleX < 0 ? aSize.width : 0));
  const double originY =
      aTransform._32 +
      scaleY * (double(aPosition.y) + (scaleY < 0 ? aSize.height : 0));
  const double right = originX + std::abs(scaleX) * aDisplaySize.width;
  const double bottom = originY + std::abs(scaleY) * aDisplaySize.height;

  const double left = std::floor(originX);
  const double top = std::floor(originY);
  const double snappedWidth = std::ceil(right) - left;
  const double snappedHeight = std::ceil(bottom) - top;
  if (!FitsInInt32(originX) || !FitsInInt32(originY) || !FitsInInt32(right) ||
      !FitsInInt32(bottom) || !FitsInInt32(snappedWidth) ||
      !FitsInInt32(snappedHeight)) {
    return Nothing();
  }
  return Some(gfx::IntRect(int32_t(left), int32_t(top), int32_t(snappedWidth),
                           int32_t(snappedHeight)));
}

// Along one axis, finds the part of the source range
// [aSourceStart, aSourceStart + aSourceLength) that is shown by the visible
// part of the destination range. The source is stretched over the whole
// destination, so the visible fraction of the destination is the fraction of
// the source to keep. The result is rounded outwards and clamped to the source
// range. Returns {start, end}.
std::pair<int32_t, int32_t> CropAxis(int32_t aSourceStart,
                                     int32_t aSourceLength, int32_t aDestStart,
                                     int32_t aDestLength, int32_t aVisibleStart,
                                     int32_t aVisibleLength, bool aMirror) {
  // Visible part of the destination, as fractions in [0, 1].
  double from = (double(aVisibleStart) - aDestStart) / aDestLength;
  double to =
      (double(aVisibleStart) + aVisibleLength - aDestStart) / aDestLength;
  if (aMirror) {
    // The source is mirrored within the destination, so the fractions are
    // counted from the opposite end of the source.
    std::tie(from, to) = std::pair(1 - to, 1 - from);
  }
  const int32_t start = std::max(
      aSourceStart, int32_t(std::floor(aSourceStart + from * aSourceLength)));
  const int32_t end =
      std::min(aSourceStart + aSourceLength,
               int32_t(std::ceil(aSourceStart + to * aSourceLength)));
  return {start, end};
}

}  // namespace

Maybe<NativeLayerAndroid::Geometry> NativeLayerAndroid::ComputeGeometry(
    const gfx::IntRect& aDisplay) const {
  // ASurfaceControl can only express a scale (a negative one mirrors) and a
  // translation. Reject rotation, skew, perspective, and degenerate scales.
  if (!mTransform.Is2D()) {
    return Nothing();
  }
  const gfx::Matrix m = mTransform.As2D();
  if (m._12 != 0 || m._21 != 0 || !std::isfinite(m._11) ||
      !std::isfinite(m._22) || m._11 == 0 || m._22 == 0) {
    return Nothing();
  }

  // Where the display rect lands on the window, before clipping.
  const Maybe<gfx::IntRect> destination =
      ComputeDestination(m, mPosition, mSize, aDisplay.Size());
  if (!destination) {
    return Nothing();
  }

  // Where it lands after clipping. A fully clipped layer is still valid; it
  // is represented by an empty Geometry, which hides the layer.
  const gfx::IntRect visible =
      mClip ? destination->Intersect(*mClip) : *destination;
  if (visible.IsEmpty()) {
    return Some(Geometry{});
  }

  // The buffer is mirrored when exactly one of the transform's sign flip and
  // the layer's flipped surface applies vertically. Horizontally only the
  // transform matters.
  const bool mirrorX = m._11 < 0;
  const bool mirrorY = (m._22 < 0) != mFlipped;

  // Crop the source to the part that the visible destination shows.
  const auto [sourceLeft, sourceRight] =
      CropAxis(aDisplay.x, aDisplay.width, destination->x, destination->width,
               visible.x, visible.width, mirrorX);
  const auto [sourceTop, sourceBottom] =
      CropAxis(aDisplay.y, aDisplay.height, destination->y, destination->height,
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
