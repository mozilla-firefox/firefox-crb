/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include <cstring>

#include "builtin/ModuleObject.h"
#include "js/Modules.h"
#include "js/PropertyAndElement.h"
#include "js/PropertyDescriptor.h"
#include "jsapi-tests/tests.h"
#include "vm/EnvironmentObject.h"
#include "vm/JSAtomUtils.h"
#include "vm/JSObject.h"

#include "vm/JSObject-inl.h"
#include "vm/ObjectOperations-inl.h"

BEGIN_TEST(testModuleEnvironment_synthetic) {
  JS::RootedValue defaultExport(cx, JS::Int32Value(42));
  JS::RootedObject module(
      cx, JS::CreateDefaultExportSyntheticModule(cx, defaultExport));
  CHECK(module);
  JS::RootedObject env(cx,
                       &module->as<js::ModuleObject>().initialEnvironment());
  CHECK(env);

  for (const char* name : {"default", "missing"}) {
    bool exists = strcmp(name, "default") == 0;
    JS::RootedString str(cx, JS_NewStringCopyZ(cx, name));
    CHECK(str);
    JS::RootedId id(cx);
    CHECK(JS_StringToId(cx, str, &id));

    JS::RootedObject holder(cx);
    js::PropertyResult prop;
    CHECK(js::LookupProperty(cx, env, id, &holder, &prop));
    CHECK_EQUAL(!prop.isNotFound(), exists);
    if (exists) {
      CHECK_EQUAL(holder, env);
    }

    bool found;
    CHECK(JS_HasPropertyById(cx, env, id, &found));
    CHECK_EQUAL(found, exists);

    JS::RootedValue value(cx);
    CHECK(JS_GetPropertyById(cx, env, id, &value));
    CHECK_SAME(value, exists ? defaultExport : JS::UndefinedValue());

    JS::Rooted<mozilla::Maybe<JS::PropertyDescriptor>> desc(cx);
    CHECK(JS_GetOwnPropertyDescriptorById(cx, env, id, &desc));
    CHECK_EQUAL(desc.isSome(), exists);
    if (exists) {
      CHECK_SAME(desc->value(), defaultExport);
      CHECK(desc->enumerable());
      CHECK(!desc->writable());
      CHECK(!desc->configurable());
    }

    JS::RootedValue receiver(cx, JS::ObjectValue(*env));
    JS::RootedValue replacement(cx, JS::Int32Value(99));
    JS::ObjectOpResult result;
    CHECK(js::SetProperty(cx, env, id, replacement, receiver, result));
    CHECK(!result.ok());
    CHECK(JS_GetPropertyById(cx, env, id, &value));
    CHECK_SAME(value, exists ? defaultExport : JS::UndefinedValue());
  }

  JS::Rooted<JS::IdVector> names(cx, JS::IdVector(cx));
  CHECK(JS_Enumerate(cx, env, &names));
  CHECK_EQUAL(names.length(), 1u);
  CHECK(JS_LinearStringEqualsLiteral(names[0].toLinearString(), "default"));

  return true;
}
END_TEST(testModuleEnvironment_synthetic)
