/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef MOZILLA_LAYERS_AndroidImageConsumer
#define MOZILLA_LAYERS_AndroidImageConsumer

#include "GLTypes.h"
#include "mozilla/Maybe.h"
#include "mozilla/RefPtr.h"
#include "mozilla/StaticPtr.h"
#include "mozilla/UniquePtrExtensions.h"
#include "mozilla/gfx/2D.h"
#include "mozilla/gfx/Types.h"
#include "mozilla/layers/LayersTypes.h"
#include "nsISupportsImpl.h"

namespace mozilla {

namespace gl {
class GLContext;
}  // namespace gl

namespace layers {

class AndroidImageReader;
class AndroidImageWrapper;

/**
 * A class represents GL texture of current frame of AndroidImageReader that is
 * used by WebRender in RenderThread.
 */
class AndroidImageConsumer final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(AndroidImageConsumer)

  static already_AddRefed<AndroidImageConsumer> Create(
      AndroidImageReader* aImageReader, gl::GLContext* aGL, bool aIsShared);

  AndroidImageConsumer(AndroidImageReader* aImageReader, gl::GLContext* aGL,
                       GLuint aTextureHandle, bool aIsShared);

  bool PrepareTexture(AndroidMediaCodecFrameId aFrameId);
  bool NeedsUpdateRetry() const { return mNeedsUpdateRetry; }
  void NotifyReadCompletionUnknown();

  void SetReadFenceFd(UniqueFileHandle&& aFenceFd);

  GLuint GetGlTextureHandle() { return mTextureHandle; }
  gfx::SurfaceFormat GetFormat();
  gfx::IntSize GetSize();

  const GpuProcessAndroidImageReaderId mImageReaderId;
  const RefPtr<gl::GLContext> mGL;
  const GLuint mTextureHandle;

 protected:
  virtual ~AndroidImageConsumer();

  // Only the map's shared consumer unregisters itself. A private consumer is
  // owned by one frame's render host, keeping its image and texture stable.
  const bool mIsShared;
  RefPtr<AndroidImageReader> mImageReader;
  AndroidMediaCodecFrameId mCurrentFrameId;
  RefPtr<AndroidImageWrapper> mCurrentImage;
  bool mNeedsUpdateRetry = false;
  // A failed import may have changed the texture binding. Keep the old image
  // for fence routing, but never treat that texture as its cached pixels.
  bool mTextureValid = false;
};

}  // namespace layers
}  // namespace mozilla

#endif
