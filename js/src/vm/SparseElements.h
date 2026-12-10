/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*-
 * vim: set ts=8 sts=2 et sw=2 tw=80:
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef vm_SparseElements_h
#define vm_SparseElements_h

#include <stdint.h>

#include "gc/Allocator.h"
#include "gc/ZoneAllocator.h"
#include "js/HashTable.h"
#include "js/Value.h"
#include "vm/PropertyInfo.h"

namespace js {

class NativeObject;
enum class IntegrityLevel;

// Hash map storing the sparse elements of a NativeObject. This is allocated
// with the buffer allocator, is owned by the object and is stored in the
// trailer word of the object's elements (see ObjectElements::sparseMap).
//
// Values are stored without barriers. The owner is responsible for calling the
// methods below that perform the necessary pre- and post-barriers. The
// post-barrier adds the owner to the whole cell store buffer.
class SparseElements {
 public:
  class Entry {
    friend class SparseElements;

    // The value for data properties, a PrivateGCThingValue storing the
    // GetterSetter for accessor properties, and undefined for custom data
    // properties.
    Value value_;
    PropertyFlags flags_;

   public:
    Entry(PropertyFlags flags, const Value& value)
        : value_(value), flags_(flags) {}

    PropertyFlags flags() const { return flags_; }
    const Value& value() const { return value_; }
  };

 private:
  using Map =
      HashMap<uint32_t, Entry, DefaultHasher<uint32_t>, BufferAllocPolicy>;
  Map map_;

  // The number of elements when we last checked whether the elements can be
  // densified. See shouldTryDensify.
  uint32_t densifyCheckCount_ = 0;

  static void preBarrier(const Value& v);
  static void postBarrier(NativeObject* owner, const Value& v);

 public:
  explicit SparseElements(NativeObject* owner);

  static SparseElements* create(JSContext* cx, NativeObject* owner);

  uint32_t count() const { return map_.count(); }

  const Entry* lookup(uint32_t index) const {
    if (auto p = map_.readonlyThreadsafeLookup(index)) {
      return &p->value();
    }
    return nullptr;
  }

  [[nodiscard]] bool add(JSContext* cx, NativeObject* owner, uint32_t index,
                         PropertyFlags flags, const Value& value);
  void change(NativeObject* owner, uint32_t index, PropertyFlags flags,
              const Value& value);
  void setValue(NativeObject* owner, uint32_t index, const Value& value);
  void remove(uint32_t index);
  void clear();
  void freezeOrSeal(IntegrityLevel level);
  static PropertyFlags flagsForFreezeOrSeal(PropertyFlags flags,
                                            IntegrityLevel level);

  // Returns true if the caller should check whether the elements can be
  // converted to dense elements. To avoid quadratic behavior this returns
  // true only if the number of elements at least doubled since the previous
  // check.
  bool shouldTryDensify() {
    static constexpr uint32_t MinCount = 8;
    uint32_t count = map_.count();
    if (count < MinCount || count < 2 * densifyCheckCount_) {
      return false;
    }
    densifyCheckCount_ = count;
    return true;
  }

  size_t sizeOfIncludingThis(JS::Zone* zone);

  using Iter = Map::Iterator;
  Iter iter() const { return map_.iter(); }

  void trace(JSTracer* trc, NativeObject* owner);
};

using SparseElementsBuffer = gc::BufferAllocated<SparseElements>;

}  // namespace js

#endif /* vm_SparseElements_h */
