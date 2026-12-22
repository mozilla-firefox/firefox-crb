/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "chrome/common/ipc_message.h"
#include "chrome/common/ipc_message_utils.h"
#include "gtest/gtest.h"
#include "ipc/ErrorIPCUtils.h"
#include "ipc/IPCMessageUtilsSpecializations.h"
#include "mozilla/ErrorResult.h"
#include "mozilla/dom/BindingUtils.h"

using namespace mozilla;

// The error code says the union holds a Message, but the payload is that of a
// DOMException. This used to be deserialized into a type-confused ErrorResult.
TEST(ErrorResultIPC, MismatchedErrorCodeAndPayload)
{
  IPC::Message msg(MSG_ROUTING_NONE, 0);
  IPC::MessageWriter writer(msg);
  writer.WriteUInt32(
      static_cast<uint32_t>(NS_ERROR_INTERNAL_ERRORRESULT_TYPEERROR));
  WriteParam(&writer, false);
  WriteParam(&writer, true);
  WriteParam(&writer, nsCString("message"_ns));
  WriteParam(&writer, NS_ERROR_DOM_ABORT_ERR);

  IPC::MessageReader reader(msg);
  CopyableErrorResult result;
  EXPECT_FALSE(ReadParam(&reader, &result));
  result.SuppressException();
}

TEST(ErrorResultIPC, RejectJSException)
{
  IPC::Message msg(MSG_ROUTING_NONE, 0);
  IPC::MessageWriter writer(msg);
  writer.WriteUInt32(
      static_cast<uint32_t>(NS_ERROR_INTERNAL_ERRORRESULT_JS_EXCEPTION));
  WriteParam(&writer, false);
  WriteParam(&writer, false);

  IPC::MessageReader reader(msg);
  CopyableErrorResult result;
  EXPECT_FALSE(ReadParam(&reader, &result));
}
