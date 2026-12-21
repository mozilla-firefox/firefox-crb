/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * Test that an actor can recover from a recoverable error (such as an
 * allocation failure) while reading a message, instead of crashing.
 */

#include "gtest/gtest.h"

#include "mozilla/_ipdltest/IPDLUnitTest.h"
#include "mozilla/_ipdltest/PTestReadErrorChild.h"
#include "mozilla/_ipdltest/PTestReadErrorParent.h"
#include "mozilla/_ipdltest/PTestReadErrorSubChild.h"
#include "mozilla/_ipdltest/PTestReadErrorSubParent.h"

using namespace mozilla::ipc;

namespace mozilla::_ipdltest {

class TestReadErrorChild;

class TestReadErrorSubChild : public PTestReadErrorSubChild {
  NS_INLINE_DECL_REFCOUNTING(TestReadErrorSubChild, override)

 public:
  IPCResult Recv__delete__(const ReadErrorValue& aValue) override {
    ADD_FAILURE() << "Recv__delete__ called for an unreadable message";
    return IPC_OK();
  }

  bool CanRecoverFromReadError(IPC::Message::msgid_t aType,
                               IPC::ReadError aError) override {
    return aType == PTestReadErrorSub::Msg___delete____ID;
  }

  void RecoverFromReadError(IPC::Message::msgid_t aType,
                            IPC::ReadError aError) override;

  void ActorDestroy(ActorDestroyReason aWhy) override;

 private:
  ~TestReadErrorSubChild() = default;
};

class TestReadErrorChild : public PTestReadErrorChild {
  NS_INLINE_DECL_REFCOUNTING(TestReadErrorChild, override)

 public:
  already_AddRefed<PTestReadErrorSubChild> AllocPTestReadErrorSubChild()
      override {
    return MakeAndAddRef<TestReadErrorSubChild>();
  }

  IPCResult RecvValue(const ReadErrorStruct& aValue) override {
    EXPECT_FALSE(aValue.value().mFailOnRead);
    mReceivedIds.AppendElement(aValue.id());
    return IPC_OK();
  }

  bool CanRecoverFromReadError(IPC::Message::msgid_t aType,
                               IPC::ReadError aError) override {
    return aType == PTestReadError::Msg_Value__ID;
  }

  void RecoverFromReadError(IPC::Message::msgid_t aType,
                            IPC::ReadError aError) override {
    EXPECT_EQ(aType, PTestReadError::Msg_Value__ID);
    EXPECT_EQ(aError, IPC::ReadError::OutOfMemory);
    // Order the recovery with the other messages.
    mReceivedIds.AppendElement(0);
  }

  IPCResult RecvDone() override {
    EXPECT_EQ(mReceivedIds, (nsTArray<uint32_t>{1, 0, 3}));
    EXPECT_TRUE(mSubRecovered);
    EXPECT_TRUE(mSubDestroyed);
    EXPECT_TRUE(CanSend());
    Close();
    return IPC_OK();
  }

  nsTArray<uint32_t> mReceivedIds;
  bool mSubRecovered = false;
  bool mSubDestroyed = false;

 private:
  ~TestReadErrorChild() = default;
};

void TestReadErrorSubChild::RecoverFromReadError(IPC::Message::msgid_t aType,
                                                 IPC::ReadError aError) {
  EXPECT_EQ(aType, PTestReadErrorSub::Msg___delete____ID);
  EXPECT_EQ(aError, IPC::ReadError::OutOfMemory);
  auto* manager = static_cast<TestReadErrorChild*>(Manager());
  EXPECT_FALSE(manager->mSubDestroyed);
  manager->mSubRecovered = true;
}

void TestReadErrorSubChild::ActorDestroy(ActorDestroyReason aWhy) {
  EXPECT_EQ(aWhy, Deletion);
  auto* manager = static_cast<TestReadErrorChild*>(Manager());
  EXPECT_TRUE(manager->mSubRecovered);
  manager->mSubDestroyed = true;
}

class TestReadErrorSubParent : public PTestReadErrorSubParent {
  NS_INLINE_DECL_REFCOUNTING(TestReadErrorSubParent, override)

 private:
  ~TestReadErrorSubParent() = default;
};

class TestReadErrorParent : public PTestReadErrorParent {
  NS_INLINE_DECL_REFCOUNTING(TestReadErrorParent, override)

 private:
  ~TestReadErrorParent() = default;
};

IPDL_TEST(TestReadError) {
  auto sub = MakeRefPtr<TestReadErrorSubParent>();
  ASSERT_TRUE(mActor->SendPTestReadErrorSubConstructor(sub));

  ASSERT_TRUE(mActor->SendValue(
      ReadErrorStruct(1, ReadErrorValue{1, false /* mFailOnRead */})));
  // mFailOnRead is true here, so this message (2) will "fail" to read, and
  // RecoverFromReadError() should be called instead of RecvValue()
  ASSERT_TRUE(mActor->SendValue(
      ReadErrorStruct(2, ReadErrorValue{2, true /* mFailOnRead */})));
  ASSERT_TRUE(mActor->SendValue(
      ReadErrorStruct(3, ReadErrorValue{3, false /* mFailOnRead */})));
  // Same for __delete__: it will "fail" too, and RecoverFromReadError() should
  // be called instead of Recv__delete__(). And the actor should still be
  // destroyed.
  ASSERT_TRUE(PTestReadErrorSubParent::Send__delete__(
      sub, ReadErrorValue{4, true /* mFailOnRead */}));
  ASSERT_TRUE(mActor->SendDone());
}

}  // namespace mozilla::_ipdltest
