/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The WebExtension process side of native webRequest dispatch: runs the
// listeners for the events that the parent sends, and sends their results
// back.

#include "mozilla/extensions/WebRequestEventsChild.h"

#include "js/Array.h"
#include "js/PropertyAndElement.h"
#include "js/Wrapper.h"
#include "mozilla/AutoRestore.h"
#include "mozilla/ClearOnShutdown.h"
#include "mozilla/StaticPtr.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/ToJSValue.h"
#include "mozilla/dom/ipc/StructuredCloneData.h"
#include "mozilla/extensions/WebRequestHeaders.h"
#include "mozilla/extensions/WebRequestNative.h"
#include "mozilla/extensions/WebRequestResults.h"
#include "nsContentUtils.h"

namespace mozilla::extensions {

using namespace dom;

static StaticRefPtr<WebRequestNativeBatchHandler> sBatchHandler;
static StaticRefPtr<WebRequestEventsChild> sEventsChild;

// Results queued in the extension process, sent once per task.
struct ChildResults {
  nsTArray<WebRequestEventResult> mResults;
  nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>> mClonedResults;
  bool mFlushScheduled = false;
};
static StaticAutoPtr<ChildResults> sChildResults;

static void FlushChildResults() {
  sChildResults->mFlushScheduled = false;
  if (sEventsChild && sEventsChild->CanSend() &&
      !sChildResults->mResults.IsEmpty()) {
    (void)sEventsChild->SendEventResults(sChildResults->mResults,
                                         sChildResults->mClonedResults);
  }
  sChildResults->mResults.Clear();
  sChildResults->mClonedResults.Clear();
}

static void QueueChildResult(uint64_t aEventId,
                             Maybe<WebRequestBlockingResponse>&& aResponse,
                             dom::ipc::StructuredCloneData* aCloned) {
  if (!aEventId) {
    return;
  }
  if (!sChildResults) {
    sChildResults = new ChildResults();
    ClearOnShutdown(&sChildResults);
  }
  int32_t clonedIndex = -1;
  if (aCloned) {
    sChildResults->mClonedResults.AppendElement(
        WrapNotNull(RefPtr<dom::ipc::StructuredCloneData>(aCloned)));
    clonedIndex = int32_t(sChildResults->mClonedResults.Length() - 1);
  }
  sChildResults->mResults.AppendElement(
      WebRequestEventResult(aEventId, std::move(aResponse), clonedIndex));
  if (!sChildResults->mFlushScheduled) {
    sChildResults->mFlushScheduled = true;
    nsContentUtils::RunInStableState(
        NS_NewRunnableFunction("WebRequestNative::FlushChildResults", [] {
          if (sChildResults) {
            FlushChildResults();
          }
        }));
  }
}

/* static */
void WebRequestEventsChild::Create(
    mozilla::ipc::Endpoint<PWebRequestEventsChild>&& aEndpoint) {
  MOZ_ASSERT(NS_IsMainThread());
  auto actor = MakeRefPtr<WebRequestEventsChild>();
  if (!aEndpoint.Bind(actor)) {
    return;
  }
  if (!sEventsChild) {
    ClearOnShutdown(&sEventsChild);
  }
  sEventsChild = actor;
}

void WebRequestEventsChild::ActorDestroy(ActorDestroyReason aWhy) {
  if (sEventsChild == this) {
    sEventsChild = nullptr;
  }
}

// The native details of the batch whose handler is running, for
// nativeListenerArgs().
static nsTArray<MozWebRequestEventDetails>* sBatchDetails = nullptr;

/* static */
void WebRequestNative::NativeListenerArgs(const GlobalObject& aGlobal,
                                          int32_t aDetailsIndex,
                                          JS::Handle<JSObject*> aScope,
                                          JS::MutableHandle<JSObject*> aRetVal,
                                          ErrorResult& aRv) {
  if (!sBatchDetails || aDetailsIndex < 0 ||
      size_t(aDetailsIndex) >= sBatchDetails->Length()) {
    aRv.ThrowInvalidStateError("No such native details");
    return;
  }
  JSContext* cx = aGlobal.Context();
  JS::Rooted<JSObject*> scope(cx, js::CheckedUnwrapStatic(aScope));
  if (!scope) {
    aRv.ThrowSecurityError("Cannot access the scope");
    return;
  }
  JS::Rooted<JSObject*> args(cx);
  {
    JSAutoRealm ar(cx, scope);
    JS::Rooted<JS::Value> details(cx);
    if (!ToJSValue(cx, (*sBatchDetails)[aDetailsIndex], &details)) {
      aRv.NoteJSContextException(cx);
      return;
    }
    JS::Rooted<JSObject*> obj(cx, &details.toObject());
    // Like WebRequest.sys.mjs, which always sets proxyInfo, and does not send
    // urgentSend to extensions.
    bool has = false;
    if (!JS_HasProperty(cx, obj, "proxyInfo", &has) ||
        (!has && !JS_DefineProperty(cx, obj, "proxyInfo", JS::NullHandleValue,
                                    JSPROP_ENUMERATE)) ||
        !JS_DeleteProperty(cx, obj, "urgentSend")) {
      aRv.NoteJSContextException(cx);
      return;
    }
    args = JS::NewArrayObject(cx, JS::HandleValueArray(details));
    if (!args) {
      aRv.NoteJSContextException(cx);
      return;
    }
  }
  if (!JS_WrapObject(cx, &args)) {
    aRv.NoteJSContextException(cx);
    return;
  }
  aRetVal.set(args);
}

mozilla::ipc::IPCResult WebRequestEventsChild::RecvHandleEvents(
    nsTArray<MozWebRequestEventDetails>&& aDetails,
    nsTArray<NotNull<RefPtr<dom::ipc::StructuredCloneData>>>&& aClonedDetails,
    nsTArray<WebRequestQueuedEvent>&& aEvents) {
  auto failAll = [&]() {
    for (const auto& event : aEvents) {
      QueueChildResult(event.eventId(), Nothing(), nullptr);
    }
  };
  RefPtr<WebRequestNativeBatchHandler> callback = sBatchHandler.get();
  JSObject* callbackGlobal =
      callback ? callback->CallbackGlobalOrNull() : nullptr;
  AutoJSAPI jsapi;
  if (!callbackGlobal || !jsapi.Init(callbackGlobal)) {
    failAll();
    return IPC_OK();
  }
  JSContext* cx = jsapi.cx();

  Sequence<MozWebRequestNativeEvent> events;
  for (const auto& in : aEvents) {
    MozWebRequestNativeEvent* out = events.AppendElement(fallible);
    if (!out) {
      failAll();
      return IPC_OK();
    }
    out->mChildId = in.childId();
    out->mListenerId = in.listenerId();
    out->mEventName = in.eventName();
    out->mEventId = in.eventId();
    out->mClonedIndex = in.clonedDetailsIndex();
    out->mDetailsIndex = in.detailsIndex();
  }

  binding_detail::AutoSequence<JS::Value> clonedDetails;
  SequenceRooter<JS::Value> rooter(cx, &clonedDetails);
  for (const auto& data : aClonedDetails) {
    JS::Rooted<JS::Value> value(cx);
    ErrorResult rv;
    data->Read(cx, &value, rv);
    if (rv.MaybeSetPendingException(cx)) {
      jsapi.ReportException();
      value.setUndefined();
    }
    if (!clonedDetails.AppendElement(value, fallible)) {
      failAll();
      return IPC_OK();
    }
  }

  ErrorResult rv;
  {
    AutoRestore<nsTArray<MozWebRequestEventDetails>*> restore(sBatchDetails);
    sBatchDetails = &aDetails;
    callback->Call(events, clonedDetails, rv);
  }
  if (rv.Failed()) {
    rv.SuppressException();
    failAll();
  }
  return IPC_OK();
}

static Maybe<nsTArray<WebRequestHeaderChangeIPC>> ToIPCHeaderChanges(
    JSContext* aCx, JS::Handle<JSObject*> aResult, const char* aName) {
  JS::Rooted<JS::Value> value(aCx);
  if (!JS_GetProperty(aCx, aResult, aName, &value)) {
    JS_ClearPendingException(aCx);
    return Nothing();
  }
  // Like applyChanges, which only applies a truthy requestHeaders or
  // responseHeaders.
  if (!JS::ToBoolean(value)) {
    return Nothing();
  }
  nsTArray<WebRequestHeaderChange> changes;
  if (!ParseHeaderChanges(aCx, value, changes)) {
    return Nothing();
  }
  nsTArray<WebRequestHeaderChangeIPC> out;
  for (const auto& change : changes) {
    out.AppendElement(
        WebRequestHeaderChangeIPC(change.mName, change.mValue, change.mStop));
  }
  return Some(std::move(out));
}

/* static */
void WebRequestNative::Respond(const GlobalObject& aGlobal, uint64_t aEventId,
                               JS::Handle<JS::Value> aResult) {
  JSContext* cx = aGlobal.Context();
  WebRequestBlockingResult result;
  // Like applyChanges, which ignores results that are not objects.
  if (!aResult.isObject() || !ParseBlockingResult(cx, aResult, result)) {
    JS_ClearPendingException(cx);
    QueueChildResult(aEventId, Nothing(), nullptr);
    return;
  }
  JS::Rooted<JSObject*> obj(cx, &aResult.toObject());
  WebRequestBlockingResponse response(
      result.mCancel, result.mUpgradeToSecure, result.mRedirectUrl,
      ToIPCHeaderChanges(cx, obj, "requestHeaders"),
      ToIPCHeaderChanges(cx, obj, "responseHeaders"));
  QueueChildResult(aEventId, Some(std::move(response)), nullptr);
}

/* static */
void WebRequestNative::RespondCloned(const GlobalObject& aGlobal,
                                     uint64_t aEventId,
                                     JS::Handle<JS::Value> aResult,
                                     ErrorResult& aRv) {
  if (aResult.isUndefined()) {
    QueueChildResult(aEventId, Nothing(), nullptr);
    return;
  }
  auto data = MakeRefPtr<dom::ipc::StructuredCloneData>();
  data->Write(aGlobal.Context(), aResult, aRv);
  if (aRv.Failed()) {
    // The caller reports the exception and responds again without a result.
    return;
  }
  QueueChildResult(aEventId, Nothing(), data);
}

/* static */
void WebRequestNative::SetBatchHandler(const GlobalObject& aGlobal,
                                       WebRequestNativeBatchHandler* aHandler) {
  MOZ_ASSERT(NS_IsMainThread());
  if (!sBatchHandler) {
    ClearOnShutdown(&sBatchHandler);
  }
  sBatchHandler = aHandler;
}

}  // namespace mozilla::extensions
