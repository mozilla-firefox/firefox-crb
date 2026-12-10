/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*-
 * vim: set ts=8 sts=2 et sw=2 tw=80:
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef vm_SparseElements_h
#define vm_SparseElements_h

#include "mozilla/Assertions.h"

#include <stdint.h>

#include "gc/Allocator.h"
#include "js/Value.h"
#include "vm/PropertyInfo.h"

namespace js {

class NativeObject;
enum class IntegrityLevel;

// [SMDOC] Sparse elements
//
// Sparse elements are indexed properties of a NativeObject that aren't stored
// in the dense elements, for example because the index is very large or
// because the property is not a plain writable/enumerable/configurable data
// property.
//
// They're stored in a SparseElements table owned by the object. A pointer to
// it is stored in the trailer word of the object's elements (see
// ObjectElements::sparseMap). The table is a single buffer allocated with the
// buffer allocator:
//
//   [header] [entries (capacity)] [buckets (numBuckets)]
//
// Entries are stored in insertion order. Removed entries are marked with
// RemovedIndex and are dropped when the table is compacted or grown. Because
// indices are often added in ascending order, iteration is usually close to
// sorted order, which makes sorting the keys for enumeration cheap.
//
// Small tables (capacity <= MaxLinearCapacity) have no buckets and are
// searched linearly. Larger tables have an open-addressing hash index of
// uint32_t entry offsets with linear probing.
//
// Values are stored without barriers. Methods that write values perform the
// necessary pre-barriers and a whole-cell post-barrier on the owner.
class alignas(sizeof(Value)) SparseElements : public gc::Buffer {
 public:
  struct Entry {
    uint32_t index;
    PropertyFlags flags;
    // The value for data properties, a PrivateGCThingValue storing the
    // GetterSetter for accessor properties, and undefined for custom data
    // properties.
    Value value;

    bool isRemoved() const { return index == RemovedIndex; }
  };

  // Valid indices are at most UINT32_MAX - 1.
  static constexpr uint32_t RemovedIndex = UINT32_MAX;

 private:
  static constexpr uint32_t EmptyBucket = UINT32_MAX;
  static constexpr uint32_t MaxLinearCapacity = 8;
  static constexpr uint32_t MinCapacity = 2;

  // Number of live entries.
  uint32_t count_ = 0;

  // Number of used entries, including removed entries.
  uint32_t length_ = 0;

  uint32_t capacity_;
  uint32_t numBuckets_;

  // The number of elements when we last checked whether the elements can be
  // densified. See shouldTryDensify.
  uint32_t densifyCheckCount_ = 0;

  explicit SparseElements(uint32_t capacity);

  static uint32_t numBucketsForCapacity(uint32_t capacity) {
    return capacity <= MaxLinearCapacity ? 0 : capacity * 2;
  }
  static size_t allocSize(uint32_t capacity);

  Entry* entries() { return reinterpret_cast<Entry*>(this + 1); }
  const Entry* entries() const {
    return reinterpret_cast<const Entry*>(this + 1);
  }
  uint32_t* buckets() {
    return reinterpret_cast<uint32_t*>(entries() + capacity_);
  }
  const uint32_t* buckets() const {
    return reinterpret_cast<const uint32_t*>(entries() + capacity_);
  }

  static uint32_t hash(uint32_t index) {
    return uint32_t((uint64_t(index) * 0x9E3779B97F4A7C15ULL) >> 32);
  }

  uint32_t findEntry(uint32_t index) const;
  void insertBucket(uint32_t entryOffset);
  void rebuildBuckets();
  void compactInPlace();
  static SparseElements* create(JSContext* cx, NativeObject* owner,
                                uint32_t capacity);

  static void preBarrier(const Value& v);
  static void postBarrier(NativeObject* owner, const Value& v);

 public:
  uint32_t count() const { return count_; }

  const Entry* lookup(uint32_t index) const {
    uint32_t offset = findEntry(index);
    return offset == EmptyBucket ? nullptr : &entries()[offset];
  }

  // Add a new element to |owner|'s table. This may replace the table.
  [[nodiscard]] static bool add(JSContext* cx, NativeObject* owner,
                                uint32_t index, PropertyFlags flags,
                                const Value& value);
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
    if (count_ < MinCount || count_ < 2 * densifyCheckCount_) {
      return false;
    }
    densifyCheckCount_ = count_;
    return true;
  }

  size_t sizeOfIncludingThis(JS::Zone* zone);

  void traceEntries(JSTracer* trc);

  // Iterates over the live entries in insertion order. The table must not be
  // modified during iteration.
  class Iter {
    const Entry* cur_;
    const Entry* end_;
#ifdef DEBUG
    const SparseElements* table_;
    uint32_t length_;
#endif

    void settle() {
      while (cur_ < end_ && cur_->isRemoved()) {
        cur_++;
      }
    }

   public:
    explicit Iter(const SparseElements* table)
        : cur_(table->entries()),
          end_(table->entries() + table->length_)
#ifdef DEBUG
          ,
          table_(table),
          length_(table->length_)
#endif
    {
      settle();
    }
    bool done() const {
      MOZ_ASSERT(table_->length_ == length_);
      return cur_ == end_;
    }
    void next() {
      MOZ_ASSERT(!done());
      cur_++;
      settle();
    }
    const Entry& get() const {
      MOZ_ASSERT(!done());
      return *cur_;
    }
  };
  Iter iter() const { return Iter(this); }
};

static_assert(sizeof(SparseElements) % sizeof(Value) == 0);
static_assert(sizeof(SparseElements::Entry) == 16);

}  // namespace js

#endif /* vm_SparseElements_h */
