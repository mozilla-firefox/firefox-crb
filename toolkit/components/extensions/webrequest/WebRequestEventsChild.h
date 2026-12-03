/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestEventsChild_h
#define mozilla_extensions_WebRequestEventsChild_h

#include "mozilla/extensions/PWebRequestEventsChild.h"

namespace mozilla::extensions {

// Lives on the main thread of the WebExtension process.
class WebRequestEventsChild final : public PWebRequestEventsChild {
 public:
  NS_INLINE_DECL_REFCOUNTING(WebRequestEventsChild, final)

  static void Create(Endpoint<PWebRequestEventsChild>&& aEndpoint);

  MOZ_CAN_RUN_SCRIPT_BOUNDARY
  mozilla::ipc::IPCResult RecvHandleEvents(
      nsTArray<dom::MozWebRequestEventDetails>&& aDetails,
      nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&& aClonedDetails,
      nsTArray<WebRequestQueuedEvent>&& aEvents);

  void ActorDestroy(ActorDestroyReason aWhy) override;

 private:
  ~WebRequestEventsChild() = default;
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestEventsChild_h
