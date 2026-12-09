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

// Render-thread-only owner of the buffers submitted to SurfaceControls. A
// buffer is set on its control once; geometry-only changes must not set it
// again, as that would create another Android reference to track.
class AndroidSurfaceControlSubmission final {
 public:
  using DrawSurface = NativeLayerAndroidSurfaceHandler::Surface;

  struct Update {
    RefPtr<AndroidSurfaceControl::Surface> mControl;
    // Null clears the control's buffer. Otherwise a fresh TakeFrontSurface()
    // result with its acquire fence intact.
    UniquePtr<DrawSurface> mSurface;
  };

  AndroidSurfaceControlSubmission();
  ~AndroidSurfaceControlSubmission();
  AndroidSurfaceControlSubmission(const AndroidSurfaceControlSubmission&) =
      delete;
  AndroidSurfaceControlSubmission& operator=(
      const AndroidSurfaceControlSubmission&) = delete;

  // Processes completed transactions and recycles released buffers. Completion
  // callbacks only enqueue stats; all pool and GL work happens here.
  void Poll();
  bool CanSubmit();
  // A fatal tracking error, as opposed to CanSubmit() being temporarily false.
  bool HasFailed() const;

  // Returns false, leaving aUpdates intact, if submission failed or too many
  // frames are in flight. Otherwise consumes aUpdates. A control may appear at
  // most once per batch, and an empty batch requires aConfigure.
  // aConfigure sets geometry, visibility and the like. It must not set buffers,
  // apply the transaction, reenter this class, or detach a control without a
  // matching clear update.
  bool Submit(std::vector<Update>& aUpdates,
              const std::function<void(AndroidSurfaceControl::Transaction&)>&
                  aConfigure = {});

  // Does not detach controls; the root must do that. Outstanding buffers are
  // discarded, not recycled. Late completion callbacks are dropped by the
  // closed Mailbox and may arrive after this object is gone.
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

#endif  // mozilla_layers_AndroidSurfaceControlSubmission_h
