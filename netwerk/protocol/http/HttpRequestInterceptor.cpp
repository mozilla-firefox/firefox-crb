/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/net/HttpRequestInterceptor.h"

#include "mozilla/ClearOnShutdown.h"
#include "mozilla/DebugOnly.h"
#include "mozilla/StaticPtr.h"
#include "nsIHttpChannel.h"
#include "nsTArray.h"
#include "nsThreadUtils.h"

namespace mozilla::net {

uint32_t HttpRequestInterceptors::sCount = 0;

static StaticAutoPtr<nsTArray<RefPtr<HttpRequestInterceptor>>> sInterceptors;

namespace {

// Resumes the channel on its own thread. The runnable owns a reference to the
// channel. If the channel's thread no longer runs tasks, the channel stays
// suspended and is leaked rather than released on the wrong thread.
class ResumeRunnable final : public Runnable {
 public:
  explicit ResumeRunnable(already_AddRefed<nsIHttpChannel> aChannel)
      : Runnable("HttpInterceptGate::Open"), mChannel(aChannel.take()) {}

  NS_IMETHOD Run() override {
    nsCOMPtr<nsIHttpChannel> channel = dont_AddRef(mChannel);
    mChannel = nullptr;
    channel->Resume();
    return NS_OK;
  }

 private:
  nsIHttpChannel* mChannel;
};

}  // namespace

HttpInterceptGate::HttpInterceptGate(nsIHttpChannel* aChannel)
    : mChannel(aChannel), mChannelThread(GetCurrentSerialEventTarget()) {
  mChannel->Suspend();
}

HttpInterceptGate::~HttpInterceptGate() { Open(); }

void HttpInterceptGate::Open() {
  if (mOpened.exchange(true)) {
    return;
  }
  if (mChannelThread->IsOnCurrentThread()) {
    nsCOMPtr<nsIHttpChannel> channel = mChannel.forget();
    channel->Resume();
    return;
  }
  DebugOnly<nsresult> rv = mChannelThread->Dispatch(
      MakeAndAddRef<ResumeRunnable>(mChannel.forget()), NS_DISPATCH_FALLIBLE);
  NS_WARNING_ASSERTION(NS_SUCCEEDED(rv),
                       "Leaking a held channel whose thread is gone");
}

already_AddRefed<HttpInterceptGate> HttpInterceptContext::Hold() {
  return do_AddRef(new HttpInterceptGate(mChannel));
}

HttpInterceptorRegistration::~HttpInterceptorRegistration() {
  HttpRequestInterceptors::Unregister(mInterceptor);
}

/* static */
UniquePtr<HttpInterceptorRegistration> HttpRequestInterceptors::Register(
    HttpRequestInterceptor* aInterceptor) {
  MOZ_ASSERT(NS_IsMainThread());
  if (!sInterceptors) {
    sInterceptors = new nsTArray<RefPtr<HttpRequestInterceptor>>();
    ClearOnShutdown(&sInterceptors);
  }
  sInterceptors->AppendElement(aInterceptor);
  sCount = sInterceptors->Length();
  return WrapUnique(new HttpInterceptorRegistration(aInterceptor));
}

/* static */
void HttpRequestInterceptors::Unregister(HttpRequestInterceptor* aInterceptor) {
  MOZ_ASSERT(NS_IsMainThread());
  if (!sInterceptors) {
    sCount = 0;
    return;
  }
  sInterceptors->RemoveElement(aInterceptor);
  sCount = sInterceptors->Length();
}

/* static */
void HttpRequestInterceptors::RunSlow(nsIHttpChannel* aChannel,
                                      HttpInterceptionPoint aPoint) {
  if (!sInterceptors) {
    return;
  }
  AutoTArray<RefPtr<HttpRequestInterceptor>, 2> interceptors(
      sInterceptors->Clone());
  HttpInterceptContext context(aChannel);
  for (auto& interceptor : interceptors) {
    interceptor->Intercept(aChannel, aPoint, context);
  }
}

}  // namespace mozilla::net
