/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RenderCompositorLayerNative.h"

#include "GLContext.h"
#include "GLContextEGL.h"
#include "GLContextProvider.h"
#include "RenderCompositorRecordedFrame.h"
#include "mozilla/ProfilerLabels.h"
#include "mozilla/ProfilerMarkers.h"
#include "mozilla/StaticPrefs_gfx.h"
#include "mozilla/gfx/Logging.h"
#include "mozilla/gfx/gfxVars.h"
#include "mozilla/layers/CompositionRecorder.h"
#include "mozilla/layers/NativeLayer.h"
#include "mozilla/layers/ProfilerScreenshots.h"
#include "mozilla/layers/SurfacePool.h"
#include "mozilla/webrender/RenderTextureHost.h"
#include "mozilla/webrender/RenderThread.h"
#include "mozilla/widget/CompositorWidget.h"

#if defined(MOZ_WAYLAND)
#  include "mozilla/layers/NativeLayerWayland.h"
#  include "mozilla/webrender/RenderLinuxTextureHost.h"
#endif

#ifdef MOZ_WIDGET_ANDROID
#  include <android/native_window_jni.h>

#  include <memory>

#  include "mozilla/java/GeckoSurfaceTextureWrappers.h"
#  include "mozilla/layers/Fence.h"
#  include "mozilla/layers/NativeLayerAndroid.h"
#  include "mozilla/webrender/RenderAndroidImageReaderImageTextureHost.h"
#  include "mozilla/widget/AndroidCompositorWidget.h"
#endif

namespace mozilla::wr {

extern LazyLogModule gRenderThreadLog;
#define LOG(...) MOZ_LOG(gRenderThreadLog, LogLevel::Debug, (__VA_ARGS__))

RenderCompositorLayerNative::RenderCompositorLayerNative(
    const RefPtr<widget::CompositorWidget>& aWidget, gl::GLContext* aGL,
    layers::NativeLayerRoot* aRoot)
    : RenderCompositor(aWidget),
      mNativeLayerRoot(aRoot ? aRoot : GetWidget()->GetNativeLayerRoot()) {
  LOG("RenderCompositorLayerNative::RenderCompositorLayerNative()");

  MOZ_ASSERT(mNativeLayerRoot);
#if defined(MOZ_WAYLAND)
  if (auto* rootWayland = mNativeLayerRoot->AsNativeLayerRootWayland()) {
    rootWayland->SetGLContext(aGL);
  }
#endif

#if defined(XP_DARWIN) || defined(MOZ_WAYLAND) || defined(MOZ_WIDGET_ANDROID)
  auto pool = RenderThread::Get()->SharedSurfacePool();
  if (pool) {
    mSurfacePoolHandle = pool->GetHandleForGL(aGL);
  }
#endif
  MOZ_RELEASE_ASSERT(mSurfacePoolHandle);
}

RenderCompositorLayerNative::~RenderCompositorLayerNative() {
  LOG("RRenderCompositorLayerNative::~RenderCompositorLayerNative()");

  mProfilerScreenshotGrabber.Destroy();
  mNativeLayerRoot->SetLayers({});
  mNativeLayerRootSnapshotter = nullptr;
  mNativeLayerRoot = nullptr;
}

bool RenderCompositorLayerNative::BeginFrame() {
  if (!MakeCurrent()) {
    gfxCriticalNote << "Failed to make render context current, can't draw.";
    return false;
  }

  if (!InitDefaultFramebuffer()) {
    return false;
  }

  return true;
}

RenderedFrameId RenderCompositorLayerNative::EndFrame(
    const nsTArray<DeviceIntRect>& aDirtyRects) {
  RenderedFrameId frameId = GetNextRenderFrameId();

  DoSwap();

  MOZ_ASSERT(mPendingGpuFences.empty());

  return frameId;
}

void RenderCompositorLayerNative::Pause() {}

bool RenderCompositorLayerNative::Resume() { return true; }

inline layers::WebRenderCompositor RenderCompositorLayerNative::CompositorType()
    const {
#if defined(XP_DARWIN)
  return layers::WebRenderCompositor::CORE_ANIMATION;
#elif defined(MOZ_WAYLAND)
  return layers::WebRenderCompositor::WAYLAND;
#else
  MOZ_ASSERT_UNREACHABLE("Unexpected to be called!");
  return layers::WebRenderCompositor::Unknown;
#endif
}

LayoutDeviceIntSize RenderCompositorLayerNative::GetBufferSize() {
  return mWidget->GetClientSize();
}

bool RenderCompositorLayerNative::ShouldUseNativeCompositor() { return false; }

bool RenderCompositorLayerNative::ShouldUseLayerCompositor() const {
  return UseLayerCompositor();
}

bool RenderCompositorLayerNative::UseLayerCompositor() const { return true; }

bool RenderCompositorLayerNative::EnableAsyncScreenshot() {
#if defined(XP_DARWIN)
  // On macOS, NativeLayerRootSnapshotterCA supports to take snapshot with
  // multiple layers.
  return true;
#else
  // Request WebRender to use only one layer for content rendering during taking
  // snapshot. In addition to the content layer, one debug layer could exist.
  mAsyncScreenshotLastFrameUsed = mCurrentFrame;
  if (!mEnableAsyncScreenshot) {
    mEnableAsyncScreenshotInNextFrame = true;
    return false;
  }
  return true;
#endif
}

void RenderCompositorLayerNative::GetCompositorCapabilities(
    CompositorCapabilities* aCaps) {
  RenderCompositor::GetCompositorCapabilities(aCaps);
}

uint32_t RenderCompositorLayerNative::GetMaxPartialPresentRects() {
  return gfx::gfxVars::WebRenderMaxPartialPresentRects();
}

void RenderCompositorLayerNative::GetWindowProperties(
    WindowProperties* aProperties) {
  // XXX
  aProperties->is_opaque = false;
  aProperties->enable_screenshot = mEnableAsyncScreenshot;
}

RenderCompositorLayerNative::Surface::~Surface() = default;

RenderCompositorLayerNative::Surface::Surface(wr::DeviceIntSize aSize,
                                              bool aIsOpaque)
    : mSize(aSize), mIsOpaque(aIsOpaque) {}

bool RenderCompositorLayerNative::MaybeReadback(
    const gfx::IntSize& aReadbackSize, const wr::ImageFormat& aReadbackFormat,
    const Range<uint8_t>& aReadbackBuffer, bool* aNeedsYFlip) {
  MOZ_RELEASE_ASSERT(aReadbackFormat == wr::ImageFormat::BGRA8);

  if (!mNativeLayerRootSnapshotter) {
    mNativeLayerRootSnapshotter = mNativeLayerRoot->CreateSnapshotter();

    if (!mNativeLayerRootSnapshotter) {
      return false;
    }
  }
  bool success = mNativeLayerRootSnapshotter->ReadbackPixels(
      aReadbackSize, gfx::SurfaceFormat::B8G8R8A8, aReadbackBuffer);

  // ReadbackPixels might have changed the current context. Make sure GL is
  // current again.
  MakeCurrent();

  if (aNeedsYFlip) {
    *aNeedsYFlip = true;
  }

  return success;
}

bool RenderCompositorLayerNative::MaybeRecordFrame(
    layers::CompositionRecorder& aRecorder) {
  if (!mNativeLayerRootSnapshotter) {
    mNativeLayerRootSnapshotter = mNativeLayerRoot->CreateSnapshotter();
  }

  if (!mNativeLayerRootSnapshotter) {
    return true;
  }

  gfx::IntSize size = GetBufferSize().ToUnknownSize();
  RefPtr<layers::profiler_screenshots::RenderSource> snapshot =
      mNativeLayerRootSnapshotter->GetWindowContents(size);
  if (!snapshot) {
    return true;
  }

  RefPtr<layers::profiler_screenshots::AsyncReadbackBuffer> buffer =
      mNativeLayerRootSnapshotter->CreateAsyncReadbackBuffer(size);
  buffer->CopyFrom(snapshot);

  RefPtr<layers::RecordedFrame> frame =
      new RenderCompositorRecordedFrame(TimeStamp::Now(), std::move(buffer));
  aRecorder.RecordFrame(frame);

  // GetWindowContents might have changed the current context. Make sure our
  // context is current again.
  MakeCurrent();
  return true;
}

bool RenderCompositorLayerNative::MaybeGrabScreenshot(
    const gfx::IntSize& aWindowSize) {
  if (!mozilla::layers::ProfilerScreenshots::IsEnabled()) {
    return false;
  }

  if (!mNativeLayerRootSnapshotter) {
    mNativeLayerRootSnapshotter = mNativeLayerRoot->CreateSnapshotter();
  }

  if (mNativeLayerRootSnapshotter) {
    mProfilerScreenshotGrabber.MaybeGrabScreenshot(*mNativeLayerRootSnapshotter,
                                                   aWindowSize);

    // MaybeGrabScreenshot might have changed the current context. Make sure our
    // context is current again.
    MakeCurrent();
  }

  return true;
}

bool RenderCompositorLayerNative::MaybeProcessScreenshotQueue() {
  mProfilerScreenshotGrabber.MaybeProcessQueue();

  // MaybeProcessQueue might have changed the current context. Make sure our
  // context is current again.
  MakeCurrent();

  return true;
}

void RenderCompositorLayerNative::WaitUntilPresentationFlushed() {
  mNativeLayerRoot->WaitUntilCommitToScreenHasBeenProcessed();
}

void RenderCompositorLayerNative::CompositorBeginFrame() {
  mAddedLayers.Clear();
  mBeginFrameTimeStamp = TimeStamp::Now();
  mSurfacePoolHandle->OnBeginFrame();
  mNativeLayerRoot->PrepareForCommit();
  mCurrentFrame++;
  if (mEnableAsyncScreenshotInNextFrame) {
    mEnableAsyncScreenshot = true;
    mEnableAsyncScreenshotInNextFrame = false;
  }
}

void RenderCompositorLayerNative::CompositorEndFrame() {
#if defined(XP_DARWIN)
  // MacOS fails rendering without the flush here.
  DoFlush();
#endif

  mNativeLayerRoot->SetLayers(mAddedLayers);
  mNativeLayerRoot->CommitToScreen();
  mSurfacePoolHandle->OnEndFrame();
  if (mEnableAsyncScreenshot &&
      (mCurrentFrame - mAsyncScreenshotLastFrameUsed) > 1) {
    mEnableAsyncScreenshot = false;
  }
}

void RenderCompositorLayerNative::BindNativeLayer(wr::NativeSurfaceId aId) {
  MOZ_RELEASE_ASSERT(!mCurrentlyBoundNativeLayer);

  auto surfaceCursor = mSurfaces.find(aId);
  MOZ_RELEASE_ASSERT(surfaceCursor != mSurfaces.end());
  Surface& surface = surfaceCursor->second;

  mCurrentlyBoundNativeLayer = surface.mNativeLayer;
}

void RenderCompositorLayerNative::UnbindNativeLayer() {
  MOZ_RELEASE_ASSERT(mCurrentlyBoundNativeLayer);

  mCurrentlyBoundNativeLayer->NotifySurfaceReady();
  mCurrentlyBoundNativeLayer = nullptr;
}

void RenderCompositorLayerNative::CreateExternalSurface(wr::NativeSurfaceId aId,
                                                        bool aIsOpaque) {
  MOZ_RELEASE_ASSERT(mSurfaces.find(aId) == mSurfaces.end());

  RefPtr<layers::NativeLayer> layer =
      mNativeLayerRoot->CreateLayerForExternalTexture(aIsOpaque);

  Surface surface{DeviceIntSize{}, aIsOpaque};
  surface.mIsExternal = true;
  surface.mNativeLayer = layer;

  mSurfaces.insert({aId, std::move(surface)});
}

void RenderCompositorLayerNative::CreateSwapChainSurface(
    wr::NativeSurfaceId aId, wr::DeviceIntSize aSize, bool aIsOpaque,
    bool aNeedsSyncDcompCommit) {
  MOZ_RELEASE_ASSERT(mSurfaces.find(aId) == mSurfaces.end());

  Surface surface{aSize, aIsOpaque};
  surface.mNativeLayer = mNativeLayerRoot->CreateLayer(
      surface.Size(), aIsOpaque, mSurfacePoolHandle);

  mSurfaces.insert({aId, std::move(surface)});
}

void RenderCompositorLayerNative::ResizeSwapChainSurface(
    wr::NativeSurfaceId aId, wr::DeviceIntSize aSize) {
  auto surfaceCursor = mSurfaces.find(aId);
  MOZ_RELEASE_ASSERT(surfaceCursor != mSurfaces.end());
  Surface& surface = surfaceCursor->second;

  MOZ_ASSERT(!surface.mIsExternal);

  if (aSize == surface.mSize) {
    return;
  }

  surface.mSize = aSize;
  surface.mNativeLayer = mNativeLayerRoot->CreateLayer(
      surface.Size(), surface.mIsOpaque, mSurfacePoolHandle);
}

void RenderCompositorLayerNative::AttachExternalImage(
    wr::NativeSurfaceId aId, wr::ExternalImageId aExternalImage) {
  RenderTextureHost* image =
      RenderThread::Get()->GetRenderTexture(aExternalImage);
  MOZ_RELEASE_ASSERT(image);

  auto surfaceCursor = mSurfaces.find(aId);
  MOZ_RELEASE_ASSERT(surfaceCursor != mSurfaces.end());

  Surface& surface = surfaceCursor->second;
  MOZ_RELEASE_ASSERT(surface.mNativeLayer);
  MOZ_RELEASE_ASSERT(surface.mIsExternal);
  surface.mNativeLayer->AttachExternalImage(image);
}

void RenderCompositorLayerNativeOGL::AttachExternalImage(
    wr::NativeSurfaceId aId, wr::ExternalImageId aExternalImage) {
#ifdef MOZ_WIDGET_ANDROID
  ReportFailure();
  return;
#endif
  RenderTextureHost* image =
      RenderThread::Get()->GetRenderTexture(aExternalImage);

  bool useGL = true;
#if defined(MOZ_WAYLAND)
  // LinuxTextureHost doesn't use GL context for direct composition.
  useGL = !(image->AsRenderLinuxTextureHost() &&
            image->AsRenderLinuxTextureHost()->SupportsDirectComposition());
#endif
  image->Lock(0, useGL ? mGL.get() : nullptr);

  RenderCompositorLayerNative::AttachExternalImage(aId, aExternalImage);
}

void RenderCompositorLayerNative::DestroySurface(NativeSurfaceId aId) {
  auto surfaceCursor = mSurfaces.find(aId);
  MOZ_RELEASE_ASSERT(surfaceCursor != mSurfaces.end());

  mSurfaces.erase(surfaceCursor);
}

/* static */
gfx::SamplingFilter RenderCompositorLayerNative::ToSamplingFilter(
    wr::ImageRendering aImageRendering) {
  if (aImageRendering == wr::ImageRendering::Auto) {
    return gfx::SamplingFilter::LINEAR;
  }
  return gfx::SamplingFilter::POINT;
}

void RenderCompositorLayerNative::AddSurface(
    wr::NativeSurfaceId aId, const wr::CompositorSurfaceTransform& aTransform,
    wr::DeviceIntRect aClipRect, wr::ImageRendering aImageRendering,
    wr::DeviceIntRect aRoundedClipRect, wr::ClipRadius aClipRadius) {
  MOZ_RELEASE_ASSERT(!mCurrentlyBoundNativeLayer);

  auto surfaceCursor = mSurfaces.find(aId);
  MOZ_RELEASE_ASSERT(surfaceCursor != mSurfaces.end());
  const Surface& surface = surfaceCursor->second;

  float sx = aTransform.scale.x;
  float sy = aTransform.scale.y;
  float tx = aTransform.offset.x;
  float ty = aTransform.offset.y;
  gfx::Matrix4x4 transform(sx, 0.0, 0.0, 0.0, 0.0, sy, 0.0, 0.0, 0.0, 0.0, 1.0,
                           0.0, tx, ty, 0.0, 1.0);

  RefPtr<layers::NativeLayer> layer = surface.mNativeLayer;
  gfx::IntPoint layerPosition(0, 0);
  layer->SetPosition(layerPosition);
  gfx::IntRect clipRect(aClipRect.min.x, aClipRect.min.y, aClipRect.width(),
                        aClipRect.height());
  layer->SetClipRect(Some(clipRect));
  gfx::Rect roundedClipRect(aRoundedClipRect.min.x, aRoundedClipRect.min.y,
                            aRoundedClipRect.width(),
                            aRoundedClipRect.height());
  gfx::RectCornerRadii clipRadius(aClipRadius.top_left, aClipRadius.top_right,
                                  aClipRadius.bottom_right,
                                  aClipRadius.bottom_left);
  gfx::RoundedRect roundedClip(roundedClipRect, clipRadius);
  layer->SetRoundedClipRect(Some(roundedClip));
  layer->SetTransform(transform);
  layer->SetSamplingFilter(ToSamplingFilter(aImageRendering));
  mAddedLayers.AppendElement(layer);

  if (surface.mIsExternal) {
    RefPtr<layers::GpuFence> fence = layer->GetGpuFence();
    if (fence && BackendType() == layers::WebRenderBackend::HARDWARE) {
      mPendingGpuFences.emplace_back(fence);
    }
  }
}

/* static */
UniquePtr<RenderCompositor> RenderCompositorLayerNativeOGL::Create(
    const RefPtr<widget::CompositorWidget>& aWidget, nsACString& aError) {
#ifdef MOZ_WIDGET_ANDROID
  // Returning nullptr lets RenderCompositor::Create() fall back to another
  // compositor. This one needs an EGL context, native fence syncs to track the
  // GPU work of each frame, and a surface pool for that context.
  RefPtr<gl::GLContext> gl = RenderThread::Get()->SingletonGL(aError);
  if (!gl || gl->GetContextType() != gl::GLContextType::EGL ||
      !gl->MakeCurrent()) {
    return nullptr;
  }
  auto* egl = gl::GLContextEGL::Cast(gl)->mEgl.get();
  if (!egl->IsExtensionSupported(gl::EGLExtension::KHR_fence_sync) ||
      !egl->IsExtensionSupported(gl::EGLExtension::ANDROID_native_fence_sync)) {
    return nullptr;
  }
  auto pool = RenderThread::Get()->SharedSurfacePool();
  if (!pool || !pool->GetHandleForGL(gl)) {
    return nullptr;
  }
  RefPtr<layers::NativeLayerRootAndroid> root =
      new layers::NativeLayerRootAndroid();
  return std::make_unique<RenderCompositorLayerNativeOGL>(aWidget,
                                                          std::move(gl), root);
#else
  RefPtr<gl::GLContext> gl = RenderThread::Get()->SingletonGL();
  if (!gl) {
    gl = gl::GLContextProvider::CreateForCompositorWidget(
        aWidget, /* aHardwareWebRender */ true, /* aForceAccelerated */ true);
    RenderThread::MaybeEnableGLDebugMessage(gl);
  }
  if (!gl || !gl->MakeCurrent()) {
    gfxCriticalNote << "Failed GL context creation for WebRender: "
                    << gfx::hexa(gl.get());
    return nullptr;
  }
  return std::make_unique<RenderCompositorLayerNativeOGL>(aWidget,
                                                          std::move(gl));
#endif
}

RenderCompositorLayerNativeOGL::RenderCompositorLayerNativeOGL(
    const RefPtr<widget::CompositorWidget>& aWidget,
    RefPtr<gl::GLContext>&& aGL, layers::NativeLayerRoot* aRoot)
    : RenderCompositorLayerNative(aWidget, aGL, aRoot), mGL(aGL) {
  MOZ_ASSERT(mGL);
#ifdef MOZ_WIDGET_ANDROID
  mAndroidRoot = static_cast<layers::NativeLayerRootAndroid*>(aRoot);
  MOZ_ASSERT(mAndroidRoot);
  // The initial WebRender clear color on Android, used until it is set.
  mAndroidRoot->SetClearColor(gfx::DeviceColor(1.0f, 1.0f, 1.0f, 1.0f));
#endif
}

RenderCompositorLayerNativeOGL::~RenderCompositorLayerNativeOGL() {
#ifdef MOZ_WIDGET_ANDROID
  // Do not report errors to the RenderThread while being destroyed.
  mFailed = true;
  CancelFrame();
  mAndroidRoot->Shutdown();
  if (MakeCurrent()) {
    java::GeckoSurfaceTexture::DestroyUnused((int64_t)gl());
  }
#endif
  if (!mGL->MakeCurrent()) {
    gfxCriticalNote
        << "Failed to make render context current during destroying.";
    // Leak resources!
    mPreviousFrameDoneFences = nullptr;
    mThisFrameDoneFences = nullptr;
    return;
  }

  if (mPreviousFrameDoneFences && mPreviousFrameDoneFences->mSync) {
    mGL->fDeleteSync(mPreviousFrameDoneFences->mSync);
  }
  if (mThisFrameDoneFences && mThisFrameDoneFences->mSync) {
    mGL->fDeleteSync(mThisFrameDoneFences->mSync);
  }
}

bool RenderCompositorLayerNativeOGL::InitDefaultFramebuffer() {
  mGL->fBindFramebuffer(LOCAL_GL_FRAMEBUFFER, mGL->GetDefaultFramebuffer());
  return true;
}

void RenderCompositorLayerNativeOGL::DoSwap() {
#ifdef MOZ_WIDGET_ANDROID
  DoSwapAndroid();
#else
  InsertFrameDoneSync();
#endif
}

void RenderCompositorLayerNativeOGL::DoFlush() {
  if (mGL->GetContextType() == gl::GLContextType::EGL) {
    const auto* gle = gl::GLContextEGL::Cast(mGL);
    const auto& egl = gle->mEgl;

    // When setting a Metal-rendered IOSurface as a CALayer's contents, pending
    // Metal commands must be explicitly scheduled to ensure they are committed
    // with the next transaction.
    // https://groups.google.com/g/angleproject/c/6UeZshVzt28/m/pRCjGEfmEwAJ
    if (egl->IsExtensionSupported(
            gl::EGLExtension::ANGLE_wait_until_work_scheduled)) {
      egl->fWaitUntilWorkScheduledANGLE();
    }
  }
  mGL->fFlush();
}

void RenderCompositorLayerNativeOGL::InsertFrameDoneSync() {
#ifdef XP_DARWIN
  // Only do this on macOS.
  // On other platforms, SwapBuffers automatically applies back-pressure.
  if (mThisFrameDoneFences && mThisFrameDoneFences->mSync) {
    mGL->fDeleteSync(mThisFrameDoneFences->mSync);
  }
  mThisFrameDoneFences =
      std::make_unique<BackPressureFences>(std::move(mPendingGpuFences));
  mThisFrameDoneFences->mSync =
      mGL->fFenceSync(LOCAL_GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
#endif
}

bool RenderCompositorLayerNativeOGL::WaitForGPU() {
  if (mPreviousFrameDoneFences) {
    for (const auto& fence : mPreviousFrameDoneFences->mGpuFences) {
      fence->ClientWait(TimeDuration::Forever());
    }

    if (mPreviousFrameDoneFences->mSync) {
      AUTO_PROFILER_LABEL("Waiting for GPU to finish previous frame", GRAPHICS);
      mGL->fClientWaitSync(mPreviousFrameDoneFences->mSync,
                           LOCAL_GL_SYNC_FLUSH_COMMANDS_BIT,
                           LOCAL_GL_TIMEOUT_IGNORED);
      mGL->fDeleteSync(mPreviousFrameDoneFences->mSync);
    }
  }
  mPreviousFrameDoneFences = std::move(mThisFrameDoneFences);
  MOZ_ASSERT(!mThisFrameDoneFences);

  return true;
}

void RenderCompositorLayerNativeOGL::BindSwapChain(
    wr::NativeSurfaceId aId, const wr::DeviceIntRect* aDirtyRects,
    size_t aNumDirtyRects) {
  BindNativeLayer(aId);
  MOZ_ASSERT(mCurrentlyBoundNativeLayer);

  gfx::IntSize size = mCurrentlyBoundNativeLayer->GetSize();
  gfx::IntRect validRect = mCurrentlyBoundNativeLayer->GetRect();

  const auto dirtyRect = [&]() {
    if (aNumDirtyRects > 0) {
      MOZ_RELEASE_ASSERT(aNumDirtyRects == 1);

      const auto& rect = aDirtyRects[0];

      // Clip rect to bufferSize
      int left = std::clamp((int)rect.min.x, 0, size.width);
      int top = std::clamp((int)rect.min.y, 0, size.height);
      int right = std::clamp((int)rect.max.x, 0, size.width);
      int bottom = std::clamp((int)rect.max.y, 0, size.height);

      int width = right - left;
      int height = bottom - top;
      MOZ_RELEASE_ASSERT(width >= 0);
      MOZ_RELEASE_ASSERT(height >= 0);

      return gfx::IntRect(left, top, width, height);
    }

    return gfx::IntRect(0, 0, size.width, size.height);
  }();

  Maybe<GLuint> fbo = mCurrentlyBoundNativeLayer->NextSurfaceAsFramebuffer(
      validRect, dirtyRect, true);
  if (!fbo) {
    // XXX
    return;
  }
  mGL->fBindFramebuffer(LOCAL_GL_FRAMEBUFFER, *fbo);
}

void RenderCompositorLayerNativeOGL::PresentSwapChain(
    wr::NativeSurfaceId aId, const wr::DeviceIntRect* aDirtyRects,
    size_t aNumDirtyRects) {
  mGL->fBindFramebuffer(LOCAL_GL_FRAMEBUFFER, 0);

  UnbindNativeLayer();
}

#ifdef MOZ_WIDGET_ANDROID
void RenderCompositorLayerNativeOGL::ReportFailure() {
  if (mFailed) {
    return;
  }
  mFailed = true;
  RenderThread::Get()->HandleWebRenderError(WebRenderError::NEW_SURFACE);
}

bool RenderCompositorLayerNativeOGL::MakeCurrent() {
  // Layers are rendered into AHardwareBuffers, so no window surface is bound.
  gl::GLContextEGL::Cast(mGL)->SetEGLSurfaceOverride(EGL_NO_SURFACE);
  return mGL->MakeCurrent();
}

bool RenderCompositorLayerNativeOGL::CollectUnusedBuffersAndMakeCurrent() {
  mSurfacePoolHandle->AsSurfacePoolHandleAndroid()->CollectUnusedBuffers();
  // Collecting buffers may select another context.
  if (!MakeCurrent() || mGL->IsContextLost()) {
    ReportFailure();
    return false;
  }
  return true;
}

bool RenderCompositorLayerNativeOGL::IsPaused() {
  return mAndroidRoot->IsPaused();
}

bool RenderCompositorLayerNativeOGL::BeginFrame() {
  mRetry = false;
  if (IsPaused() || mFailed) {
    return false;
  }
  // Retire the frames that the GPU has finished; this can also fail.
  GetLastCompletedFrameId();
  if (mFailed) {
    return false;
  }
  // Too many frames in flight is not an error: ask the RenderThread to retry
  // later. An error of the root is reported instead.
  if (!mAndroidRoot->CanDraw() || mGPUFrames.size() >= kMaxPendingGPUFrames) {
    if (mAndroidRoot->HasFailed()) {
      ReportFailure();
    } else {
      mRetry = true;
    }
    return false;
  }
  if (!CollectUnusedBuffersAndMakeCurrent() ||
      !RenderCompositorLayerNative::BeginFrame()) {
    return false;
  }
  // Destroying surface textures may select another GL context.
  java::GeckoSurfaceTexture::DestroyUnused((int64_t)gl());
  if (!MakeCurrent()) {
    return false;
  }
  mFrameInProgress = true;
  return true;
}

void RenderCompositorLayerNativeOGL::CancelFrame() {
  // Wait for the GL commands already issued for this frame, so that the
  // buffers and textures that they use can be released.
  if (mFrameInProgress) {
    FinishReads();
    mFrameInProgress = false;
  }
  mCurrentlyBoundNativeLayer = nullptr;
  mAndroidRoot->CancelFrame();
  mAddedLayers.Clear();
}

void RenderCompositorLayerNativeOGL::Pause() {
  CancelFrame();
  mAndroidRoot->Pause();
  mRequestFullRender = true;
  mRetry = false;
}

bool RenderCompositorLayerNativeOGL::Resume() {
  if (mFailed) {
    return false;
  }
  Pause();
  if (mFailed) {
    return false;
  }
  // Give the widget one chance to replace the surface before requesting
  // compositor recreation, like RenderCompositorEGL. The first failure only
  // sets mHandlingNewSurfaceError; a failure while it is set is reported.
  const auto fail = [this]() {
    if (mHandlingNewSurfaceError) {
      ReportFailure();
    } else {
      mHandlingNewSurfaceError = true;
    }
    return false;
  };
  if (!mWidget->OnResumeComposition()) {
    return fail();
  }
  // Get the ANativeWindow of the widget's current Surface. The root keeps its
  // own reference, so ours is released right after Resume().
  const auto surface = mWidget->AsAndroid()->GetEGLNativeWindow();
  if (!surface) {
    return fail();
  }
  auto* window = ANativeWindow_fromSurface(jni::GetEnvForThread(),
                                           reinterpret_cast<jobject>(surface));
  if (!window) {
    return fail();
  }
  const bool resumed = mAndroidRoot->Resume(window);
  ANativeWindow_release(window);
  if (!resumed) {
    return fail();
  }
  mHandlingNewSurfaceError = false;
  mRequestFullRender = true;
  return true;
}

void RenderCompositorLayerNativeOGL::GetCompositorCapabilities(
    CompositorCapabilities* aCaps) {
  RenderCompositorLayerNative::GetCompositorCapabilities(aCaps);
  aCaps->max_update_rects = 0;
}

void RenderCompositorLayerNativeOGL::GetWindowProperties(
    WindowProperties* aProperties) {
  RenderCompositorLayerNative::GetWindowProperties(aProperties);
  // WebRender does not create external layers (or the rounded clips that only
  // apply to them) when the window is in screenshot mode. It draws external
  // surfaces into the content layer instead.
  aProperties->enable_screenshot = true;
}

void RenderCompositorLayerNativeOGL::SetClearColor(wr::ColorF aColor) {
  mAndroidRoot->SetClearColor(
      gfx::DeviceColor(aColor.r, aColor.g, aColor.b, aColor.a));
}

void RenderCompositorLayerNativeOGL::CompositorEndFrame() {
  // Present the layers of this frame. CommitToScreen() can also decline
  // without failing, in which case the next frame is again a full render.
  mAndroidRoot->SetLayers(mAddedLayers);
  if (mAndroidRoot->CommitToScreen()) {
    mRequestFullRender = false;
  } else if (mAndroidRoot->HasFailed()) {
    ReportFailure();
  }
  mSurfacePoolHandle->OnEndFrame();
}

void RenderCompositorLayerNativeOGL::CreateExternalSurface(NativeSurfaceId,
                                                           bool) {
  ReportFailure();
}

// Blocks until the GPU has finished all submitted GL work. Used when a fence
// cannot be created or when a frame is cancelled.
bool RenderCompositorLayerNativeOGL::FinishReads() {
  if (!MakeCurrent()) {
    ReportFailure();
    return false;
  }
  GLenum error;
  {
    gl::GLContext::LocalErrorScope scope(*mGL);
    mGL->fFinish();
    error = scope.GetError();
  }
  if (error || mGL->IsContextLost()) {
    ReportFailure();
    return false;
  }
  mGPUFrames.clear();
  mCompletedId = mGPUFrameId;
  return true;
}

void RenderCompositorLayerNativeOGL::DoSwapAndroid() {
  mGPUFrameId = mLatestRenderFrameId;
  mReadFence = nullptr;
  mFrameInProgress = false;
  if (!CollectUnusedBuffersAndMakeCurrent()) {
    return;
  }
  // frameFence signals when the GPU has executed this frame. Without one, wait
  // for the GPU instead.
  auto frameFence = layers::CreateNativeFenceForGL(mGL);
  auto frameFenceCopy =
      frameFence ? DuplicateFileHandle(frameFence) : UniqueFileHandle();
  if (!frameFence || !frameFenceCopy) {
    FinishReads();
    return;
  }
  // One copy tracks the completion of the frame, see
  // GetLastCompletedFrameId(). The other is the read fence of the external
  // textures used by the frame.
  mGPUFrames.push_back({mGPUFrameId, std::move(frameFenceCopy)});
  mReadFence = new layers::FenceFileHandle(std::move(frameFence));
}

// Frames complete in order, so stop at the first one that is still pending.
RenderedFrameId RenderCompositorLayerNativeOGL::GetLastCompletedFrameId() {
  while (!mGPUFrames.empty()) {
    auto& frame = mGPUFrames.front();
    const auto state = layers::PollFence(frame.mFence);
    if (state == layers::FenceState::Pending) {
      break;
    }
    if (state == layers::FenceState::Error) {
      ReportFailure();
      break;
    }
    mCompletedId = frame.mId;
    mGPUFrames.pop_front();
  }
  return mCompletedId;
}

RenderedFrameId RenderCompositorLayerNativeOGL::UpdateFrameId() {
  auto id = RenderCompositor::UpdateFrameId();
  mGPUFrameId = id;
  if (!mFailed) {
    // Without frames in flight there is nothing to wait for, so the new id is
    // already completed. Otherwise it is completed together with the newest
    // frame in flight.
    if (mGPUFrames.empty()) {
      mCompletedId = id;
    } else {
      mGPUFrames.back().mId = id;
    }
  }
  return id;
}

// Image reader images may only be reused once the GPU has finished reading
// them. Remember the textures used by this frame; GetAndResetReadFence() hands
// them the fence of the frame.
void RenderCompositorLayerNativeOGL::MaybeWaitingForPendingReadFence(
    RenderTextureHost* aTexture) {
  if (aTexture && aTexture->AsRenderAndroidImageReaderImageTextureHost()) {
    mReadTextures.emplace_back(aTexture);
  }
}

RefPtr<layers::Fence> RenderCompositorLayerNativeOGL::GetAndResetReadFence() {
  if (mReadFence) {
    for (auto& texture : mReadTextures) {
      texture->SetReadFenceFd(
          mReadFence->AsFenceFileHandle()->DuplicateFileHandle());
    }
  }
  mReadTextures.clear();
  return mReadFence.forget();
}
#endif

}  // namespace mozilla::wr
