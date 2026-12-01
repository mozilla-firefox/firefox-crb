/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <memory>

#include "FileSystemMocks.h"
#include "fs/FileSystemThreadSafeStreamOwner.h"
#include "gtest/gtest.h"
#include "mozilla/SpinEventLoopUntil.h"
#include "mozilla/TaskQueue.h"
#include "mozilla/dom/FileSystemManager.h"
#include "mozilla/dom/FileSystemWritableFileStream.h"
#include "mozilla/dom/FileSystemWritableFileStreamChild.h"
#include "mozilla/dom/Promise.h"
#include "mozilla/dom/StorageManager.h"
#include "mozilla/dom/quota/TargetPtrHolder.h"
#include "nsFileStreams.h"

namespace mozilla::dom::fs::test {

struct StreamState {
  bool mClosed = false;
  bool mDestroyed = false;
};

class TestNativeStream final : public nsFileRandomAccessStream {
 public:
  TestNativeStream(std::shared_ptr<StreamState> aState, TaskQueue* aTaskQueue,
                   nsresult aCloseResult)
      : mState(std::move(aState)),
        mTaskQueue(aTaskQueue),
        mCloseResult(aCloseResult) {}

  NS_IMETHOD Close() override {
    EXPECT_TRUE(mTaskQueue->IsOnCurrentThread());
    mState->mClosed = true;
    return mCloseResult;
  }

 private:
  ~TestNativeStream() override {
    EXPECT_TRUE(mTaskQueue->IsOnCurrentThread());
    mState->mDestroyed = true;
  }

  std::shared_ptr<StreamState> mState;
  RefPtr<TaskQueue> mTaskQueue;
  const nsresult mCloseResult;
};

class TestWritableStreamChild final : public FileSystemWritableFileStreamChild {
 public:
  RefPtr<ClosePromise> SendClose(const bool& aAbort) override {
    EXPECT_TRUE(mAbort.isNothing());
    mAbort = Some(aAbort);
    return mClosePromise.Ensure(__func__);
  }

  Maybe<bool> mAbort;
  MozPromiseHolder<ClosePromise> mClosePromise;
};

class TestFileSystemWritableFileStream : public ::testing::Test {
 protected:
  void SetUp() override {
    nsCOMPtr<nsIGlobalObject> global = GetGlobal();
    mManager = MakeRefPtr<FileSystemManager>(global, nullptr);
    mActor = MakeRefPtr<TestWritableStreamChild>();
    auto result = FileSystemWritableFileStream::Create(
        global, mManager, mozilla::ipc::RandomAccessStreamParams(), mActor,
        FileSystemEntryMetadata("file"_ns, u"File"_ns, false));
    ASSERT_TRUE(result.isOk());
    mStream = result.unwrap();
  }

  void TearDown() override {
    mActor->ActorDestroy(mozilla::ipc::IProtocol::NormalShutdown);
    mStream = nullptr;
    mManager->Shutdown();
  }

  void SetNativeStream(nsresult aCloseResult) {
    bool initialized = false;
    InvokeAsync(mStream->mTaskQueue, __func__,
                [selfHolder = quota::TargetPtrHolder(mStream.get()), this,
                 aCloseResult]() {
                  nsCOMPtr<nsIRandomAccessStream> nativeStream =
                      new TestNativeStream(mState, selfHolder->mTaskQueue,
                                           aCloseResult);
                  selfHolder->mStreamOwner =
                      MakeRefPtr<FileSystemThreadSafeStreamOwner>(
                          selfHolder.get(), std::move(nativeStream));
                  return BoolPromise::CreateAndResolve(true, __func__);
                })
        ->Then(GetCurrentSerialEventTarget(), __func__,
               [&initialized](const BoolPromise::ResolveOrRejectValue&) {
                 initialized = true;
               });
    ASSERT_TRUE(SpinEventLoopUntil("TestFileSystemWritableFileStream::Init"_ns,
                                   [&] { return initialized; }));
  }

  MOZ_CAN_RUN_SCRIPT_BOUNDARY void CheckClose(nsresult aCloseResult,
                                              bool aAbort,
                                              bool aHasNativeStream = true) {
    if (aHasNativeStream) {
      ASSERT_NO_FATAL_FAILURE(SetNativeStream(aCloseResult));
    }

    AutoJSAPI jsapi;
    ASSERT_TRUE(jsapi.Init(GetGlobal()));
    RefPtr<FileSystemWritableFileStream> stream = mStream;
    IgnoredErrorResult error;
    RefPtr<Promise> promise =
        aAbort ? stream->Abort(jsapi.cx(), JS::UndefinedHandleValue, error)
               : stream->Close(jsapi.cx(), error);
    ASSERT_FALSE(error.Failed());
    ASSERT_TRUE(promise);
    ASSERT_TRUE(promise->SetAnyPromiseIsHandled());

    ASSERT_TRUE(SpinEventLoopUntil("TestFileSystemWritableFileStream::Send"_ns,
                                   [&] { return mActor->mAbort.isSome(); }));
    EXPECT_EQ(aAbort || NS_FAILED(aCloseResult), mActor->mAbort.value());
    EXPECT_EQ(aHasNativeStream, mState->mClosed);
    EXPECT_EQ(aHasNativeStream, mState->mDestroyed);
    EXPECT_EQ(Promise::PromiseState::Pending, promise->State());

    mActor->mClosePromise.Resolve(void_t(), __func__);
    ASSERT_TRUE(SpinEventLoopUntil(
        "TestFileSystemWritableFileStream::Close"_ns,
        [&] { return promise->State() != Promise::PromiseState::Pending; }));
    EXPECT_TRUE(stream->IsDone());
    if (aAbort || NS_SUCCEEDED(aCloseResult)) {
      EXPECT_EQ(Promise::PromiseState::Resolved, promise->State());
    } else {
      EXPECT_EQ(Promise::PromiseState::Rejected, promise->State());
      JS::Rooted<JSObject*> promiseObject(jsapi.cx(), promise->PromiseObj());
      JS::Rooted<JS::Value> value(jsapi.cx(),
                                  JS::GetPromiseResult(promiseObject));
      ASSERT_TRUE(value.isObject());
      RefPtr<DOMException> exception;
      UNWRAP_OBJECT(DOMException, &value.toObject(), exception);
      ASSERT_TRUE(exception);
      EXPECT_EQ(NS_ERROR_DOM_ABORT_ERR,
                static_cast<nsresult>(exception->Result()));
    }

    bool done = false;
    stream->OnDone()->Then(
        GetCurrentSerialEventTarget(), __func__,
        [&](const BoolPromise::ResolveOrRejectValue& aValue) {
          EXPECT_EQ(aAbort || NS_SUCCEEDED(aCloseResult), aValue.IsResolve());
          if (aValue.IsReject()) {
            EXPECT_EQ(aCloseResult, aValue.RejectValue());
          }
          done = true;
        });
    ASSERT_TRUE(SpinEventLoopUntil(
        "TestFileSystemWritableFileStream::OnDone"_ns, [&] { return done; }));
  }

  std::shared_ptr<StreamState> mState = std::make_shared<StreamState>();
  RefPtr<FileSystemManager> mManager;
  RefPtr<TestWritableStreamChild> mActor;
  RefPtr<FileSystemWritableFileStream> mStream;
};

TEST_F(TestFileSystemWritableFileStream, CloseCommitsAfterClosingNativeStream) {
  CheckClose(NS_OK, false);
}

TEST_F(TestFileSystemWritableFileStream, CloseAbortsOnQuotaFailure) {
  CheckClose(NS_ERROR_FILE_NO_DEVICE_SPACE, false);
}

TEST_F(TestFileSystemWritableFileStream, CloseAbortsOnIOFailure) {
  CheckClose(NS_ERROR_FAILURE, false);
}

TEST_F(TestFileSystemWritableFileStream, AbortIgnoresCloseFailure) {
  CheckClose(NS_ERROR_FILE_NO_DEVICE_SPACE, true);
}

TEST_F(TestFileSystemWritableFileStream, CloseWithoutNativeStream) {
  CheckClose(NS_OK, false, false);
}

}  // namespace mozilla::dom::fs::test
