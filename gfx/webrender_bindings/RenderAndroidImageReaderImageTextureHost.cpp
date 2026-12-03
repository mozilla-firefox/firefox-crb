/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "RenderAndroidImageReaderImageTextureHost.h"

#include "GLContext.h"
#include "GLReadTexImageHelper.h"
#include "OGLShaderConfig.h"
#include "mozilla/CheckedInt.h"
#include "mozilla/StaticPrefs_gfx.h"
#include "mozilla/gfx/2D.h"
#include "mozilla/layers/AndroidHardwareBuffer.h"
#include "mozilla/layers/AndroidImageConsumer.h"
#include "mozilla/layers/AndroidImageReader.h"
#include "mozilla/layers/TextureHostOGL.h"
#include "mozilla/webrender/RenderThread.h"

namespace mozilla {
namespace wr {

RenderAndroidImageReaderImageTextureHost::
    RenderAndroidImageReaderImageTextureHost(
        const layers::GpuProcessAndroidImageReaderId aImageReaderId,
        const layers::AndroidMediaCodecFrameId aFrameId,
        const gfx::IntSize aSize, const gfx::SurfaceFormat aFormat)
    : mImageReaderId(aImageReaderId),
      mFrameId(aFrameId),
      mSize(aSize),
      mFormat(aFormat) {
  MOZ_COUNT_CTOR_INHERITED(RenderAndroidImageReaderImageTextureHost,
                           RenderTextureHost);
}

RenderAndroidImageReaderImageTextureHost::
    ~RenderAndroidImageReaderImageTextureHost() {
  MOZ_COUNT_DTOR_INHERITED(RenderAndroidImageReaderImageTextureHost,
                           RenderTextureHost);
}

gfx::IntSize RenderAndroidImageReaderImageTextureHost::GetSize() const {
  return mSize;
}

void RenderAndroidImageReaderImageTextureHost::SetReadFenceFd(
    UniqueFileHandle&& aFenceFd) {
  if (!mAndroidImageConsumer) {
    return;
  }
  mAndroidImageConsumer->SetReadFenceFd(std::move(aFenceFd));
}

void RenderAndroidImageReaderImageTextureHost::NotifyReadCompletionUnknown() {
  if (mAndroidImageConsumer) {
    mAndroidImageConsumer->NotifyReadCompletionUnknown();
  }
}

bool RenderAndroidImageReaderImageTextureHost::NeedsUpdateRetry() const {
  return mAndroidImageConsumer && mAndroidImageConsumer->NeedsUpdateRetry();
}

bool RenderAndroidImageReaderImageTextureHost::EnsureLockable() {
  MOZ_RELEASE_ASSERT(mGL);
  if (!mGL->MakeCurrent()) {
    return false;
  }

  if (!mAndroidImageConsumer) {
    auto imageReaderMap = layers::GpuProcessAndroidImageReaderMap::Get();
    if (!imageReaderMap) {
      return false;
    }
    if (StaticPrefs::gfx_webrender_layer_compositor()) {
      auto reader = imageReaderMap->GetImageReader(mImageReaderId);
      if (!reader) {
        return false;
      }
      mAndroidImageConsumer = layers::AndroidImageConsumer::Create(
          reader, mGL, /* aIsShared */ false);
    } else {
      mAndroidImageConsumer =
          imageReaderMap->GetImageConsumer(mImageReaderId, mGL);
    }
    if (!mAndroidImageConsumer) {
      return false;
    }
  }

  if (!mAndroidImageConsumer->PrepareTexture(mFrameId)) {
    return false;
  }

  if (mAndroidImageConsumer->GetSize() != mSize) {
    gfxCriticalNoteOnce << "AndroidImageReader size mismatch: actual="
                        << mAndroidImageConsumer->GetSize()
                        << ", expected=" << mSize;
    return false;
  }
  MOZ_RELEASE_ASSERT(mAndroidImageConsumer->GetFormat() == mFormat);

  const auto handle = mAndroidImageConsumer->GetGlTextureHandle();
  gl::GLContext::LocalErrorScope scope(*mGL);
  ActivateBindAndTexParameteri(mGL, LOCAL_GL_TEXTURE0,
                               LOCAL_GL_TEXTURE_EXTERNAL_OES, handle);
  return !scope.GetError() && !mGL->IsContextLost();
}

wr::WrExternalImage RenderAndroidImageReaderImageTextureHost::Lock(
    uint8_t aChannelIndex, gl::GLContext* aGL) {
  MOZ_ASSERT(aChannelIndex == 0);

  if (mGL.get() != aGL) {
    if (mGL) {
      // This should not happen.
      MOZ_ASSERT_UNREACHABLE("Unexpected GL context");
      return InvalidToWrExternalImage();
    }
    mGL = aGL;
  }

  if (!mGL || !mGL->MakeCurrent()) {
    return InvalidToWrExternalImage();
  }

  if (!EnsureLockable()) {
    return InvalidToWrExternalImage();
  }

  const auto handle = mAndroidImageConsumer->GetGlTextureHandle();
  const gfx::IntSize size = GetSize();
  return NativeTextureToWrExternalImage(handle, 0.0, 0.0,
                                        static_cast<float>(size.width),
                                        static_cast<float>(size.height));
}

void RenderAndroidImageReaderImageTextureHost::Unlock() {}

size_t RenderAndroidImageReaderImageTextureHost::Bytes() {
  const auto size = GetSize();
  if (size.IsEmpty()) {
    return 0;
  }
  const auto bytes =
      CheckedInt<size_t>(size.width) * size.height * BytesPerPixel(GetFormat());
  return bytes.isValid() ? bytes.value() : 0;
}

gfx::SurfaceFormat RenderAndroidImageReaderImageTextureHost::GetFormat() const {
  MOZ_ASSERT(mFormat == gfx::SurfaceFormat::R8G8B8A8 ||
             mFormat == gfx::SurfaceFormat::R8G8B8X8);

  if (mFormat == gfx::SurfaceFormat::R8G8B8A8) {
    return gfx::SurfaceFormat::B8G8R8A8;
  }

  if (mFormat == gfx::SurfaceFormat::R8G8B8X8) {
    return gfx::SurfaceFormat::B8G8R8X8;
  }

  gfxCriticalNoteOnce
      << "Unexpected color format of RenderAndroidImageReaderImageTextureHost";

  return gfx::SurfaceFormat::UNKNOWN;
}

already_AddRefed<gfx::DataSourceSurface>
RenderAndroidImageReaderImageTextureHost::ReadTexImage() {
  const auto size = GetSize();
  if (size.IsEmpty()) {
    return nullptr;
  }
  const auto format = GetFormat();
  // Reject an unrepresentable row size before acquiring an image or using GL.
  const auto stride = CheckedInt<int32_t>(size.width) * BytesPerPixel(format);
  if (!stride.isValid()) {
    return nullptr;
  }

  if (!mGL) {
    mGL = RenderThread::Get()->SingletonGL();
    if (!mGL) {
      return nullptr;
    }
  }

  if (!EnsureLockable()) {
    return nullptr;
  }

  /* Allocate resulting image surface */
  RefPtr<gfx::DataSourceSurface> surf =
      gfx::Factory::CreateDataSourceSurfaceWithStride(size, format,
                                                      stride.value());
  if (!surf) {
    return nullptr;
  }

  layers::ShaderConfigOGL config = layers::ShaderConfigFromTargetAndFormat(
      LOCAL_GL_TEXTURE_EXTERNAL, format);
  int shaderConfig = config.mFeatures;

  const auto handle = mAndroidImageConsumer->GetGlTextureHandle();
  bool ret = mGL->ReadTexImageHelper()->ReadTexImage(
      surf, handle, LOCAL_GL_TEXTURE_EXTERNAL, size, gfx::Matrix4x4(),
      shaderConfig, /* aYInvert */ false);
  if (!ret || mGL->IsContextLost()) {
    // The helper may have sampled the AImage before readback failed. Its
    // producer must not reuse that image until these reads have completed.
    GLenum error;
    {
      gl::GLContext::LocalErrorScope scope(*mGL);
      mGL->fFinish();
      error = scope.GetError();
    }
    if (error || mGL->IsContextLost()) {
      mAndroidImageConsumer->NotifyReadCompletionUnknown();
    }
    return nullptr;
  }

  return surf.forget();
}

bool RenderAndroidImageReaderImageTextureHost::MapPlane(
    RenderCompositor* aCompositor, uint8_t aChannelIndex,
    PlaneInfo& aPlaneInfo) {
  RefPtr<gfx::DataSourceSurface> readback = ReadTexImage();
  if (!readback) {
    return false;
  }

  gfx::DataSourceSurface::MappedSurface map;
  if (!readback->Map(gfx::DataSourceSurface::MapType::READ, &map)) {
    return false;
  }

  mReadback = readback;
  aPlaneInfo.mSize = GetSize();
  aPlaneInfo.mStride = map.mStride;
  aPlaneInfo.mData = map.mData;
  return true;
}

void RenderAndroidImageReaderImageTextureHost::UnmapPlanes() {
  if (mReadback) {
    mReadback->Unmap();
    mReadback = nullptr;
  }
}

RefPtr<layers::TextureSource>
RenderAndroidImageReaderImageTextureHost::CreateTextureSource(
    layers::TextureSourceProvider* aProvider) {
  if (!mGL) {
    mGL = RenderThread::Get()->SingletonGL();
    if (!mGL) {
      return nullptr;
    }
  }
  if (!EnsureLockable()) {
    return nullptr;
  }
  if (!mAndroidImageConsumer) {
    return nullptr;
  }
  return new layers::AndroidImageReaderImageTextureSource(
      aProvider, mAndroidImageConsumer, GetFormat(), LOCAL_GL_TEXTURE_EXTERNAL,
      LOCAL_GL_CLAMP_TO_EDGE, GetSize());
}

}  // namespace wr
}  // namespace mozilla
