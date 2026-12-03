/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_layers_AndroidSurfaceControlSubmission_h
#define mozilla_layers_AndroidSurfaceControlSubmission_h

#include <functional>
#include <unordered_map>
#include <vector>

#include "mozilla/layers/AndroidSurfaceControl.h"
#include "mozilla/layers/NativeLayerAndroidSurfaceHandler.h"

namespace mozilla::layers {

// Render-thread-only owner of submitted buffer checkouts. Each buffer is set
// on one SurfaceControl exactly once. Geometry-only changes must not set that
// buffer again: doing so would create another Android reference to track.
class AndroidSurfaceControlSubmission final {
 public:
  using DrawSurface = NativeLayerAndroidSurfaceHandler::Surface;

  struct Update {
    RefPtr<AndroidSurfaceControl::Surface> mControl;
    // Null clears the control's current buffer. Otherwise this must be a fresh
    // checkout obtained with TakeFrontSurface(), with its acquire fence intact.
    UniquePtr<DrawSurface> mSurface;
  };

  AndroidSurfaceControlSubmission();
  ~AndroidSurfaceControlSubmission();
  AndroidSurfaceControlSubmission(const AndroidSurfaceControlSubmission&) =
      delete;
  AndroidSurfaceControlSubmission& operator=(
      const AndroidSurfaceControlSubmission&) = delete;

  // Poll before drawing, and again before submission. Completion callbacks
  // merely enqueue owned stats; all pool/GL operations happen here. An owner
  // that cannot submit should retry at a later frame, without blocking this
  // thread.
  void Poll();
  bool CanSubmit();
  // Distinguish a fatal tracking error from temporary backpressure.
  bool HasFailed() const;

  // Returns false, leaving aUpdates and their acquire fences intact, if the
  // submission failed or too many frames are in flight. On success this
  // consumes and clears aUpdates. Controls may occur at most once per batch.
  // aConfigure may change geometry/visibility/etc. It MUST NOT set buffers,
  // apply the transaction, reenter this owner, or detach a control without a
  // matching clear update. This owner must track all buffer changes to controls
  // it manages. An empty batch requires aConfigure to supply metadata changes.
  bool Submit(std::vector<Update>& aUpdates,
              const std::function<void(AndroidSurfaceControl::Transaction&)>&
                  aConfigure = {});

  // Call on the render thread before teardown. It does not detach controls;
  // the root must do that separately. Outstanding buffers are discarded, never
  // recycled. Late callbacks retain only a closed thread-safe mailbox and may
  // safely arrive after the submission owner and render resources are gone.
  void Shutdown();

 private:
  struct Buffer;
  struct Change;
  struct Frame;
  class Mailbox;
  void Fail();
  // Return false if the stats do not match the frame's changes.
  static bool ApplyCompletion(Frame& aFrame,
                              AndroidSurfaceControl::TransactionStats& aStats);
  // Signaled once the frame was presented and all its previous buffers are
  // free to be reused.
  static FenceState GetFrameState(const Frame& aFrame);

  // Frames submitted to SurfaceControl whose buffers are not yet free.
  static constexpr size_t kMaxInFlight = 3;

  uint64_t mNextId = 1;
  bool mClosed = false;
  bool mFailed = false;
  RefPtr<Mailbox> mMailbox;
  std::unordered_map<ASurfaceControl*, UniquePtr<Buffer>> mCurrent;
  std::unordered_map<uint64_t, UniquePtr<Frame>> mFrames;
};

}  // namespace mozilla::layers
#endif
