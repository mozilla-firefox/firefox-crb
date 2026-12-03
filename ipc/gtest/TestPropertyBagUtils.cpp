/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"

#include "mozilla/dom/PropertyBagUtils.h"
#include "IPCTestUtils.h"
#include "nsHashPropertyBag.h"

namespace mozilla::ipc {

TEST(PropertyBagUtils, Int64RoundTrip)
{
  RefPtr<nsHashPropertyBag> bag = new nsHashPropertyBag();
  const uint64_t big = uint64_t(1) << 60;
  ASSERT_TRUE(NS_SUCCEEDED(bag->SetPropertyAsUint64(u"u64"_ns, big + 1)));
  ASSERT_TRUE(NS_SUCCEEDED(bag->SetPropertyAsInt64(u"i64"_ns, -int64_t(big))));

  IPC::Message msg(MSG_ROUTING_NONE, 0);
  {
    IPC::MessageWriter writer(msg);
    IPC::ParamTraits<nsIPropertyBag2*>::Write(&writer, bag);
  }
  MockActor actor;
  IPC::MessageReader reader(msg, &actor);
  RefPtr<nsIPropertyBag2> out;
  ASSERT_TRUE(IPC::ParamTraits<nsIPropertyBag2*>::Read(&reader, &out));
  ASSERT_TRUE(out);

  uint64_t u64 = 0;
  ASSERT_TRUE(NS_SUCCEEDED(out->GetPropertyAsUint64(u"u64"_ns, &u64)));
  EXPECT_EQ(u64, big + 1);
  int64_t i64 = 0;
  ASSERT_TRUE(NS_SUCCEEDED(out->GetPropertyAsInt64(u"i64"_ns, &i64)));
  EXPECT_EQ(i64, -int64_t(big));
}

}  // namespace mozilla::ipc
