/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*-
 * vim: set ts=8 sts=2 et sw=2 tw=80:
 *
 * Copyright 2016 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#include "wasm/WasmJSPrototypes.h"

#ifdef ENABLE_WASM_CUSTOM_DESCRIPTORS

#  include "mozilla/DebugOnly.h"
#  include "mozilla/Span.h"
#  include "mozilla/Sprintf.h"
#  include "mozilla/Utf8.h"

#  include "js/CallAndConstruct.h"
#  include "js/friend/ErrorMessages.h"
#  include "vm/JSAtomUtils.h"
#  include "vm/JSFunction.h"
#  include "vm/ObjectOperations.h"
#  include "vm/PlainObject.h"
#  include "vm/SelfHosting.h"
#  include "wasm/WasmBinary.h"
#  include "wasm/WasmGcObject.h"
#  include "wasm/WasmInstance.h"

#  include "vm/JSAtomUtils-inl.h"
#  include "vm/JSObject-inl.h"

using namespace js;
using namespace js::wasm;

static constexpr uint32_t MaxConfiguredMethods = 100000;

static constexpr size_t CalleeSlot = 0;

enum class MethodKind : uint8_t { Method = 0, Getter = 1, Setter = 2 };

static bool ConfiguredMethod(JSContext* cx, unsigned argc, JS::Value* vp) {
  CallArgs args = CallArgsFromVp(argc, vp);
  RootedValue fn(cx,
                 args.callee().as<JSFunction>().getExtendedSlot(CalleeSlot));

  InvokeArgs argsAndThis(cx);
  if (!argsAndThis.init(cx, size_t(args.length()) + 1)) {
    return false;
  }
  argsAndThis[0].set(args.thisv());
  for (size_t i = 0; i < args.length(); i++) {
    argsAndThis[i + 1].set(args[i]);
  }

  return JS::Call(cx, UndefinedHandleValue, fn, argsAndThis, args.rval());
}

static bool ConfiguredConstructor(JSContext* cx, unsigned argc, JS::Value* vp) {
  CallArgs args = CallArgsFromVp(argc, vp);
  RootedValue fn(cx,
                 args.callee().as<JSFunction>().getExtendedSlot(CalleeSlot));

  // Read newTarget.prototype before the call, as the self-hosted wrappers do.
  RootedObject proto(cx);
  if (args.isConstructing()) {
    RootedObject newTarget(cx, &args.newTarget().toObject());
    if (!GetPrototypeFromConstructor(cx, newTarget, JSProto_Object, &proto)) {
      return false;
    }
  }

  InvokeArgs invokeArgs(cx);
  if (!FillArgumentsFromArraylike(cx, invokeArgs, args)) {
    return false;
  }
  RootedValue result(cx);
  if (!JS::Call(cx, UndefinedHandleValue, fn, invokeArgs, &result)) {
    return false;
  }

  if (!args.isConstructing() || result.isObject()) {
    args.rval().set(result);
    return true;
  }

  PlainObject* obj =
      proto ? NewPlainObjectWithProto(cx, proto) : NewPlainObject(cx);
  if (!obj) {
    return false;
  }
  args.rval().setObject(*obj);
  return true;
}

namespace {

// Implements the configureAll algorithm of the custom descriptors JS-API.
class MOZ_STACK_CLASS Configurator {
  JSContext* cx_;
  Decoder& d_;
  Handle<WasmArrayObject*> prototypes_;
  Handle<WasmArrayObject*> functions_;
  HandleValue constructors_;
  uint32_t funcIndex_ = 0;
  RootedObjectVector configuredConstructors_;

  bool report(unsigned errorNumber, const char* message) {
    char offset[16];
    SprintfLiteral(offset, "%zu", d_.currentOffset());
    JS_ReportErrorNumberASCII(cx_, GetErrorMessage, nullptr, errorNumber,
                              message, offset);
    return false;
  }
  bool trap(const char* message) {
    report(JSMSG_WASM_CONFIGURE_ALL_TRAP, message);
    if (!cx_->isThrowingOutOfMemory()) {
      MarkPendingExceptionAsTrap(cx_);
    }
    return false;
  }
  bool typeError(const char* message) {
    return report(JSMSG_WASM_CONFIGURE_ALL_TYPE, message);
  }

  bool readPrototype(uint32_t index, MutableHandleObject proto) {
    RootedAnyRef ref(cx_);
    if (!prototypes_->getItemAsRef(cx_, index, &ref)) {
      return false;
    }
    RootedValue value(cx_, ref.get().toJSValue());
    if (!value.isObjectOrNull()) {
      return typeError("prototype is not an object or null");
    }
    proto.set(value.toObjectOrNull());
    return true;
  }

  bool readName(MutableHandleId id) {
    uint32_t length;
    const uint8_t* bytes;
    if (!d_.readVarU32(&length) || length > d_.bytesRemain() ||
        !d_.readBytes(length, &bytes)) {
      return trap("unexpected end of data");
    }
    if (!mozilla::IsUtf8(mozilla::AsChars(mozilla::Span(bytes, length)))) {
      return trap("name is not valid UTF-8");
    }
    JSAtom* atom =
        AtomizeUTF8Chars(cx_, reinterpret_cast<const char*>(bytes), length);
    if (!atom) {
      return false;
    }
    id.set(AtomToId(atom));
    return true;
  }

  bool readFunction(MutableHandleFunction func) {
    if (funcIndex_ >= functions_->numElements_) {
      return trap("not enough functions");
    }
    RootedAnyRef ref(cx_);
    if (!functions_->getItemAsRef(cx_, funcIndex_, &ref)) {
      return false;
    }
    if (ref.get().isNull()) {
      return trap("function is null");
    }
    func.set(&ref.get().toJSObject().as<JSFunction>());
    funcIndex_++;
    return true;
  }

  // Sets `result` to null if `target` has too many parameters for a
  // self-hosted wrapper.
  bool newSelfHostedWrapper(const char* factory, unsigned nargs,
                            Handle<JSAtom*> name, HandleFunction target,
                            MutableHandleFunction result) {
    Rooted<PropertyName*> factoryName(
        cx_, Atomize(cx_, factory, strlen(factory))->asPropertyName());
    FixedInvokeArgs<2> args(cx_);
    args[0].setObject(*target);
    args[1].setNumber(nargs);
    RootedValue fn(cx_);
    if (!CallSelfHostedFunction(cx_, factoryName, UndefinedHandleValue, args,
                                &fn)) {
      return false;
    }
    result.set(nullptr);
    // The factory returns null for too many parameters. A Debugger's
    // onNativeCall hook can also replace what it returns with anything.
    if (!fn.isObject() || !fn.toObject().is<JSFunction>()) {
      return true;
    }
    JSFunction* wrapper = &fn.toObject().as<JSFunction>();
    // Only take a function that is still unnamed, as new closures are.
    if (!wrapper->isSelfHostedBuiltin() || wrapper->isConstructor() ||
        wrapper->maybePartialExplicitName()) {
      return true;
    }
    result.set(wrapper);
    result->setFlags(result->flags().clearGuessedAtom());
    result->setAtom(name);
    return true;
  }

  JSFunction* newWrapper(Native native, unsigned nargs, HandleId id,
                         FunctionPrefixKind prefix, HandleFunction target) {
    Rooted<JSAtom*> name(cx_, IdToFunctionName(cx_, id, prefix));
    if (!name) {
      return nullptr;
    }
    RootedFunction selfHosted(cx_);
    if (!newSelfHostedWrapper("MakeConfiguredMethod", nargs, name, target,
                              &selfHosted)) {
      return nullptr;
    }
    if (selfHosted) {
      return selfHosted;
    }
    JSFunction* wrapper =
        NewNativeFunction(cx_, native, nargs, name,
                          gc::AllocKind::FUNCTION_EXTENDED, TenuredObject);
    if (!wrapper) {
      return nullptr;
    }
    wrapper->initExtendedSlot(CalleeSlot, ObjectValue(*target));
    return wrapper;
  }

  bool defineData(HandleObject obj, HandleId id, HandleObject value,
                  JS::PropertyAttributes attributes) {
    Rooted<PropertyDescriptor> desc(
        cx_, PropertyDescriptor::Data(ObjectValue(*value), attributes));
    return DefineProperty(cx_, obj, id, desc);
  }

  // Reads a vec(methodconfig). Methods on a prototype receive `this` as their
  // first argument, static methods on a constructor are installed unwrapped.
  bool readMethods(HandleObject target, bool isStatic, uint32_t count) {
    RootedId id(cx_);
    RootedFunction func(cx_);
    for (uint32_t i = 0; i < count; i++) {
      uint8_t kindByte;
      if (!d_.readFixedU8(&kindByte)) {
        return trap("unexpected end of data");
      }
      if (kindByte > uint8_t(MethodKind::Setter)) {
        return trap("unknown method kind");
      }
      MethodKind kind = MethodKind(kindByte);
      if (!readName(&id) || !readFunction(&func)) {
        return false;
      }

      if (!isStatic) {
        FunctionPrefixKind prefix = FunctionPrefixKind::None;
        if (kind == MethodKind::Getter) {
          prefix = FunctionPrefixKind::Get;
        } else if (kind == MethodKind::Setter) {
          prefix = FunctionPrefixKind::Set;
        }
        unsigned nargs = func->nargs() ? func->nargs() - 1 : 0;
        func = newWrapper(ConfiguredMethod, nargs, id, prefix, func);
        if (!func) {
          return false;
        }
      }

      if (kind == MethodKind::Method) {
        if (!defineData(target, id, func,
                        {JS::PropertyAttribute::Configurable,
                         JS::PropertyAttribute::Writable})) {
          return false;
        }
        continue;
      }

      Rooted<PropertyDescriptor> desc(cx_, PropertyDescriptor::Empty());
      desc.setEnumerable(false);
      desc.setConfigurable(true);
      if (kind == MethodKind::Getter) {
        desc.setGetter(func);
      } else {
        desc.setSetter(func);
      }
      if (!DefineProperty(cx_, target, id, desc)) {
        return false;
      }
    }
    return true;
  }

  bool readMethodCount(uint32_t* count) {
    if (!d_.readVarU32(count)) {
      return trap("expected method count");
    }
    if (*count > MaxConfiguredMethods) {
      return trap("too many methods");
    }
    return true;
  }

  bool readConstructor(HandleObject proto, HandleObject parent,
                       MutableHandleObject result) {
    if (!proto) {
      return typeError("constructor requires a prototype object");
    }
    RootedFunction target(cx_);
    RootedId id(cx_);
    if (!readFunction(&target) || !readName(&id)) {
      return false;
    }
    if (!constructors_.isObject()) {
      return typeError("constructors argument is not an object");
    }
    RootedObject constructors(cx_, &constructors_.toObject());

    Rooted<JSAtom*> name(cx_, IdToFunctionName(cx_, id));
    if (!name) {
      return false;
    }
    RootedFunction ctor(cx_);
    if (!newSelfHostedWrapper("MakeConfiguredConstructor", target->nargs(),
                              name, target, &ctor)) {
      return false;
    }
    if (ctor) {
      ctor->setIsConstructor();
      if (parent && !SetPrototype(cx_, ctor, parent)) {
        return false;
      }
    } else {
      ctor = NewFunctionWithProto(cx_, ConfiguredConstructor, target->nargs(),
                                  FunctionFlags::NATIVE_CTOR, nullptr, name,
                                  parent, gc::AllocKind::FUNCTION_EXTENDED,
                                  TenuredObject);
      if (!ctor) {
        return false;
      }
      ctor->initExtendedSlot(CalleeSlot, ObjectValue(*target));
    }

    RootedId prototypeId(cx_, NameToId(cx_->names().prototype));
    RootedId constructorId(cx_, NameToId(cx_->names().constructor));
    if (!defineData(ctor, prototypeId, proto, {}) ||
        !defineData(proto, constructorId, ctor,
                    {JS::PropertyAttribute::Configurable,
                     JS::PropertyAttribute::Writable}) ||
        !defineData(constructors, id, ctor,
                    {JS::PropertyAttribute::Configurable,
                     JS::PropertyAttribute::Enumerable,
                     JS::PropertyAttribute::Writable})) {
      return false;
    }

    uint32_t count;
    if (!readMethodCount(&count) || !readMethods(ctor, true, count)) {
      return false;
    }
    result.set(ctor);
    return true;
  }

  bool readProtoconfig(uint32_t protoIndex) {
    if (protoIndex >= prototypes_->numElements_) {
      return trap("not enough prototypes");
    }
    RootedObject proto(cx_);
    if (!readPrototype(protoIndex, &proto)) {
      return false;
    }

    int32_t parentIndex;
    if (!d_.readVarS32(&parentIndex)) {
      return trap("expected parent index");
    }
    RootedObject parentConstructor(cx_);
    if (parentIndex >= 0 && uint32_t(parentIndex) < protoIndex) {
      if (!proto) {
        return typeError("null prototype cannot have a parent");
      }
      RootedObject parent(cx_);
      if (!readPrototype(parentIndex, &parent) ||
          !SetPrototype(cx_, proto, parent)) {
        return false;
      }
      parentConstructor = configuredConstructors_[parentIndex];
    } else if (parentIndex != -1) {
      return trap("invalid parent index");
    }

    uint32_t hasConstructor;
    if (!d_.readVarU32(&hasConstructor)) {
      return trap("expected constructor count");
    }
    if (hasConstructor > 1) {
      return trap("too many constructors");
    }
    RootedObject constructor(cx_);
    if (hasConstructor &&
        !readConstructor(proto, parentConstructor, &constructor)) {
      return false;
    }
    if (!configuredConstructors_.append(constructor)) {
      return false;
    }

    uint32_t count;
    if (!readMethodCount(&count)) {
      return false;
    }
    if (count > 0 && !proto) {
      return typeError("methods require a prototype object");
    }
    return readMethods(proto, false, count);
  }

 public:
  Configurator(JSContext* cx, Decoder& d, Handle<WasmArrayObject*> prototypes,
               Handle<WasmArrayObject*> functions, HandleValue constructors)
      : cx_(cx),
        d_(d),
        prototypes_(prototypes),
        functions_(functions),
        constructors_(constructors),
        configuredConstructors_(cx) {}

  bool run() {
    uint32_t numPrototypes;
    if (!d_.readVarU32(&numPrototypes)) {
      return trap("expected prototype count");
    }
    for (uint32_t i = 0; i < numPrototypes; i++) {
      if (!readProtoconfig(i)) {
        return false;
      }
    }
    if (numPrototypes != prototypes_->numElements_ ||
        funcIndex_ != functions_->numElements_ || !d_.done()) {
      return trap("unused data, prototypes or functions");
    }
    return true;
  }
};

}  // namespace

int32_t wasm::PrototypesConfigureAll(Instance* instance,
                                     WasmArrayObject* prototypes,
                                     WasmArrayObject* functions,
                                     WasmArrayObject* data,
                                     void* constructorsRef) {
  JSContext* cx = instance->cx();
  if (!prototypes || !functions || !data) {
    ReportTrapError(cx, JSMSG_WASM_DEREF_NULL);
    return -1;
  }
  mozilla::DebugOnly<const ArrayType*> dataType(&data->typeDef().arrayType());
  MOZ_ASSERT(dataType->elementType() == StorageType::I8);

  Rooted<WasmArrayObject*> prototypesArray(cx, prototypes);
  Rooted<WasmArrayObject*> functionsArray(cx, functions);
  RootedValue constructors(
      cx, AnyRef::fromCompiledCode(constructorsRef).toJSValue());

  Bytes bytes;
  if (!bytes.append(data->data_, data->numElements_)) {
    ReportOutOfMemory(cx);
    return -1;
  }

  UniqueChars error;
  Decoder d(bytes.begin(), bytes.end(), 0, &error);
  Configurator configurator(cx, d, prototypesArray, functionsArray,
                            constructors);
  return configurator.run() ? 0 : -1;
}

#endif  // ENABLE_WASM_CUSTOM_DESCRIPTORS
