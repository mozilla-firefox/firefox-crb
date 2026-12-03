/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_extensions_WebRequestEventsParent_h
#define mozilla_extensions_WebRequestEventsParent_h

#include "mozilla/extensions/PWebRequestEventsParent.h"

namespace mozilla::extensions {

// Lives on the native dispatcher's task queue in the parent process. One
// instance per WebExtension process.
class WebRequestEventsParent final : public PWebRequestEventsParent {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(WebRequestEventsParent, final)

  explicit WebRequestEventsParent(uint64_t aContentParentId)
      : mContentParentId(aContentParentId) {}

  uint64_t ContentParentId() const { return mContentParentId; }

  mozilla::ipc::IPCResult RecvEventResults(
      nsTArray<WebRequestEventResult>&& aResults,
      nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&&
          aClonedResults);

  void ActorDestroy(ActorDestroyReason aWhy) override;

 private:
  ~WebRequestEventsParent() = default;

  const uint64_t mContentParentId;
};

}  // namespace mozilla::extensions

#endif  // mozilla_extensions_WebRequestEventsParent_h
