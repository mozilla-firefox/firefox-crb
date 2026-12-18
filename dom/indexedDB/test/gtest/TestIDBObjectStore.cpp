/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "IDBObjectStore.h"
#include "IndexedDatabase.h"
#include "IndexedDatabaseInlines.h"
#include "gtest/gtest.h"
#include "js/Exception.h"
#include "js/StructuredClone.h"
#include "mozilla/dom/Blob.h"
#include "mozilla/dom/ScriptSettings.h"
#include "mozilla/dom/SimpleGlobalObject.h"
#include "xpcpublic.h"

namespace mozilla::dom {

TEST(DOM_IndexedDB_ObjectStore, DeserializeValue)
{
  JS::Rooted<JSObject*> global(
      RootingCx(), SimpleGlobalObject::Create(
                       SimpleGlobalObject::GlobalType::BindingDetail));
  AutoJSAPI jsapi;
  ASSERT_TRUE(jsapi.Init(global));
  JSContext* cx = jsapi.cx();
  constexpr auto scope = JS::StructuredCloneScope::DifferentProcess;
  JSStructuredCloneData data(scope);
  JS::Rooted<JS::Value> value(cx, JS::Int32Value(42));
  ASSERT_TRUE(JS_WriteStructuredClone(cx, value, &data, scope,
                                      JS::CloneDataPolicy(), nullptr, nullptr,
                                      JS::UndefinedHandleValue));

  char header[sizeof(uint64_t)];
  auto iter = data.Start();
  ASSERT_TRUE(data.ReadBytes(iter, header, sizeof(header)));
  JSStructuredCloneData truncated(scope);
  ASSERT_TRUE(truncated.AppendBytes(header, sizeof(header)));

  indexedDB::StructuredCloneReadInfoChild info(std::move(data), {}, nullptr);
  JS::Rooted<JS::Value> result(cx);
  ASSERT_TRUE(IDBObjectStore::DeserializeValue(cx, std::move(info), &result));
  ASSERT_TRUE(result.isInt32());
  EXPECT_EQ(result.toInt32(), 42);
  EXPECT_EQ(info.Data().Size(), 0u);

  RefPtr<Blob> blob = Blob::CreateStringBlob(xpc::CurrentNativeGlobal(cx),
                                             "test"_ns, u"text/plain"_ns);
  ASSERT_TRUE(blob);
  nsTArray<indexedDB::StructuredCloneFileChild> files;
  files.EmplaceBack(indexedDB::StructuredCloneFileBase::eBlob, blob);
  indexedDB::StructuredCloneReadInfoChild invalid(std::move(truncated),
                                                  std::move(files), nullptr);
  for (int attempt = 0; attempt < 2; ++attempt) {
    EXPECT_FALSE(
        IDBObjectStore::DeserializeValue(cx, std::move(invalid), &result));
    JS_ClearPendingException(cx);
    EXPECT_EQ(invalid.Data().Size(), sizeof(header));
    ASSERT_EQ(invalid.Files().Length(), 1u);
    EXPECT_EQ(invalid.Files()[0].BlobPtr(), blob);
  }

  IDBObjectStore::ClearCloneReadInfo(invalid);
  EXPECT_FALSE(invalid.HasFiles());
  EXPECT_EQ(invalid.Data().Size(), 0u);
}

}  // namespace mozilla::dom
