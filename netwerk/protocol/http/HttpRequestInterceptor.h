/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_net_HttpRequestInterceptor_h
#define mozilla_net_HttpRequestInterceptor_h

#include "mozilla/Atomics.h"
#include "mozilla/RefPtr.h"
#include "mozilla/UniquePtr.h"
#include "nsCOMPtr.h"
#include "nsISupportsImpl.h"
#include "nsThreadUtils.h"

class nsIHttpChannel;

namespace mozilla::net {

enum class HttpInterceptionPoint : uint8_t {
  // Same point as the "http-on-modify-request" observer topic.
  ModifyRequest,
  // Same point as the "http-on-before-connect" observer topic.
  BeforeConnect,
  // Same points as the "http-on-examine-response",
  // "http-on-examine-merged-response" and "http-on-examine-cached-response"
  // observer topics.
  ExamineResponse,
  ExamineMergedResponse,
  ExamineCachedResponse,
};

// Keeps a channel from proceeding past an interception point. The channel is
// suspended when the gate is created. Open() resumes it on the channel's
// thread, and so does releasing the last reference without calling Open().
// Open() and Release() may be called on any thread.
class HttpInterceptGate final {
 public:
  NS_INLINE_DECL_THREADSAFE_REFCOUNTING(HttpInterceptGate)

  void Open();

 private:
  friend class HttpInterceptContext;
  explicit HttpInterceptGate(nsIHttpChannel* aChannel);
  ~HttpInterceptGate();

  nsCOMPtr<nsIHttpChannel> mChannel;
  const nsCOMPtr<nsISerialEventTarget> mChannelThread;
  Atomic<bool> mOpened{false};
};

// Gives an interceptor a way to hold the channel at the current point. Only
// valid during HttpRequestInterceptor::Intercept().
class MOZ_STACK_CLASS HttpInterceptContext final {
 public:
  explicit HttpInterceptContext(nsIHttpChannel* aChannel)
      : mChannel(aChannel) {}

  already_AddRefed<HttpInterceptGate> Hold();

 private:
  nsIHttpChannel* const mChannel;
};

// A native alternative to the observer topics above. Interceptors are called
// synchronously on the channel's thread, after the observers for the same
// point. nsHttpChannel runs on the main thread.
class HttpRequestInterceptor {
 public:
  NS_INLINE_DECL_PURE_VIRTUAL_REFCOUNTING

  virtual void Intercept(nsIHttpChannel* aChannel, HttpInterceptionPoint aPoint,
                         HttpInterceptContext& aContext) = 0;

 protected:
  virtual ~HttpRequestInterceptor() = default;
};

// Keeps an interceptor registered until it is destroyed. Main thread.
class HttpInterceptorRegistration final {
 public:
  ~HttpInterceptorRegistration();

 private:
  friend class HttpRequestInterceptors;
  explicit HttpInterceptorRegistration(HttpRequestInterceptor* aInterceptor)
      : mInterceptor(aInterceptor) {}

  const RefPtr<HttpRequestInterceptor> mInterceptor;
};

class HttpRequestInterceptors final {
 public:
  // Main thread. The interceptor is called at every interception point that
  // a channel reaches while the registration exists. Run() iterates over a
  // copy of the list, so a Run() call that is in progress when the
  // registration is destroyed can still call the interceptor; the copy keeps
  // the interceptor alive until then.
  [[nodiscard]] static UniquePtr<HttpInterceptorRegistration> Register(
      HttpRequestInterceptor* aInterceptor);

  // Main thread, where nsHttpChannel runs.
  static void Run(nsIHttpChannel* aChannel, HttpInterceptionPoint aPoint) {
    MOZ_ASSERT(NS_IsMainThread());
    if (sCount) {
      RunSlow(aChannel, aPoint);
    }
  }

 private:
  friend class HttpInterceptorRegistration;
  static void Unregister(HttpRequestInterceptor* aInterceptor);
  static void RunSlow(nsIHttpChannel* aChannel, HttpInterceptionPoint aPoint);

  static uint32_t sCount;
};

}  // namespace mozilla::net

#endif  // mozilla_net_HttpRequestInterceptor_h
