/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*-
 * vim: set ts=8 sts=2 et sw=2 tw=80:
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "vm/SparseElements.h"

#include <bit>
#include <new>

#include "gc/Barrier.h"
#include "gc/StoreBuffer.h"
#include "gc/Tracer.h"
#include "vm/JSObject.h"
#include "vm/NativeObject.h"

#include "gc/StoreBuffer-inl.h"

using namespace js;

SparseElements::SparseElements(uint32_t capacity)
    : capacity_(capacity), numBuckets_(numBucketsForCapacity(capacity)) {
  MOZ_ASSERT(capacity >= MinCapacity);
  MOZ_ASSERT_IF(numBuckets_, std::has_single_bit(numBuckets_));
  uint32_t* b = buckets();
  for (uint32_t i = 0; i < numBuckets_; i++) {
    b[i] = EmptyBucket;
  }
}

/* static */
size_t SparseElements::allocSize(uint32_t capacity) {
  return sizeof(SparseElements) + capacity * sizeof(Entry) +
         numBucketsForCapacity(capacity) * sizeof(uint32_t);
}

/* static */
SparseElements* SparseElements::create(JSContext* cx, NativeObject* owner,
                                       uint32_t capacity) {
  void* mem = gc::AllocBuffer(owner->zone(), allocSize(capacity),
                              IsInsideNursery(owner));
  if (!mem) {
    ReportOutOfMemory(cx);
    return nullptr;
  }
  return new (mem) SparseElements(capacity);
}

/* static */
void SparseElements::preBarrier(const Value& v) {
  if (v.isGCThing()) {
    gc::ValuePreWriteBarrier(v);
  }
}

/* static */
void SparseElements::postBarrier(NativeObject* owner, const Value& v) {
  if (!v.isGCThing() || !owner->isTenured()) {
    return;
  }
  if (gc::StoreBuffer* sb = v.toGCThing()->storeBuffer()) {
    sb->putWholeCell(owner);
  }
}

uint32_t SparseElements::findEntry(uint32_t index) const {
  MOZ_ASSERT(index != RemovedIndex);
  const Entry* e = entries();
  if (numBuckets_ == 0) {
    for (uint32_t i = 0; i < length_; i++) {
      if (e[i].index == index) {
        return i;
      }
    }
    return EmptyBucket;
  }
  const uint32_t* b = buckets();
  uint32_t mask = numBuckets_ - 1;
  for (uint32_t i = hash(index) & mask;; i = (i + 1) & mask) {
    uint32_t offset = b[i];
    if (offset == EmptyBucket) {
      return EmptyBucket;
    }
    if (e[offset].index == index) {
      return offset;
    }
  }
}

void SparseElements::insertBucket(uint32_t entryOffset) {
  MOZ_ASSERT(numBuckets_ > 0);
  uint32_t* b = buckets();
  uint32_t mask = numBuckets_ - 1;
  uint32_t i = hash(entries()[entryOffset].index) & mask;
  while (b[i] != EmptyBucket) {
    i = (i + 1) & mask;
  }
  b[i] = entryOffset;
}

void SparseElements::rebuildBuckets() {
  uint32_t* b = buckets();
  for (uint32_t i = 0; i < numBuckets_; i++) {
    b[i] = EmptyBucket;
  }
  if (numBuckets_ == 0) {
    return;
  }
  for (uint32_t i = 0; i < length_; i++) {
    if (!entries()[i].isRemoved()) {
      insertBucket(i);
    }
  }
}

void SparseElements::compactInPlace() {
  Entry* e = entries();
  uint32_t dest = 0;
  for (uint32_t i = 0; i < length_; i++) {
    if (!e[i].isRemoved()) {
      if (dest != i) {
        e[dest] = e[i];
      }
      dest++;
    }
  }
  MOZ_ASSERT(dest == count_);
  length_ = count_;
  rebuildBuckets();
}

/* static */
bool SparseElements::add(JSContext* cx, NativeObject* owner, uint32_t index,
                         PropertyFlags flags, const Value& value) {
  MOZ_ASSERT(index != RemovedIndex);
  ObjectElements* header = owner->getElementsHeader();
  SparseElements* table = header->sparseMap();
  MOZ_ASSERT_IF(table, !table->lookup(index));

  if (!table || table->length_ == table->capacity_) {
    if (table && table->count_ < table->capacity_ / 2) {
      // Many entries were removed. Compact the table instead of growing it.
      table->compactInPlace();
    } else {
      uint32_t newCapacity =
          table ? table->capacity_ * 2 : uint32_t(MinCapacity);
      if (MOZ_UNLIKELY(newCapacity > (UINT32_MAX >> 2))) {
        ReportOutOfMemory(cx);
        return false;
      }
      SparseElements* newTable = create(cx, owner, newCapacity);
      if (!newTable) {
        return false;
      }
      if (table) {
        Entry* dest = newTable->entries();
        for (Iter iter(table); !iter.done(); iter.next()) {
          *dest++ = iter.get();
        }
        newTable->count_ = table->count_;
        newTable->length_ = table->count_;
        newTable->densifyCheckCount_ = table->densifyCheckCount_;
        newTable->rebuildBuckets();
        gc::FreeBuffer(owner->zone(), table);
      }
      table = newTable;
      header->setSparseMap(table);
    }
  }

  MOZ_ASSERT(table->length_ < table->capacity_);
  uint32_t offset = table->length_++;
  table->entries()[offset] = Entry{index, flags, value};
  table->count_++;
  if (table->numBuckets_ > 0) {
    table->insertBucket(offset);
  }
  postBarrier(owner, value);
  return true;
}

void SparseElements::change(NativeObject* owner, uint32_t index,
                            PropertyFlags flags, const Value& value) {
  uint32_t offset = findEntry(index);
  MOZ_ASSERT(offset != EmptyBucket);
  Entry& e = entries()[offset];
  preBarrier(e.value);
  e.value = value;
  e.flags = flags;
  postBarrier(owner, value);
}

void SparseElements::setValue(NativeObject* owner, uint32_t index,
                              const Value& value) {
  uint32_t offset = findEntry(index);
  MOZ_ASSERT(offset != EmptyBucket);
  Entry& e = entries()[offset];
  MOZ_ASSERT(e.flags.isDataProperty());
  preBarrier(e.value);
  e.value = value;
  postBarrier(owner, value);
}

void SparseElements::remove(uint32_t index) {
  uint32_t offset = findEntry(index);
  MOZ_ASSERT(offset != EmptyBucket);
  Entry& e = entries()[offset];
  preBarrier(e.value);
  e.index = RemovedIndex;
  e.value = UndefinedValue();
  count_--;

  // Removed entries remain in the buckets so that probe sequences stay
  // intact. Linear tables can drop a removed last entry.
  if (numBuckets_ == 0 && offset == length_ - 1) {
    length_--;
  } else if (count_ == 0) {
    length_ = 0;
    rebuildBuckets();
  }
}

void SparseElements::clear() {
  for (Iter iter(this); !iter.done(); iter.next()) {
    preBarrier(iter.get().value);
  }
  count_ = 0;
  length_ = 0;
  densifyCheckCount_ = 0;
  rebuildBuckets();
}

/* static */
PropertyFlags SparseElements::flagsForFreezeOrSeal(PropertyFlags flags,
                                                   IntegrityLevel level) {
  flags.clearFlag(PropertyFlag::Configurable);
  if (level == IntegrityLevel::Frozen && flags.isDataDescriptor()) {
    flags.clearFlag(PropertyFlag::Writable);
  }
  return flags;
}

void SparseElements::freezeOrSeal(IntegrityLevel level) {
  Entry* e = entries();
  for (uint32_t i = 0; i < length_; i++) {
    if (!e[i].isRemoved()) {
      e[i].flags = flagsForFreezeOrSeal(e[i].flags, level);
    }
  }
}

size_t SparseElements::sizeOfIncludingThis(JS::Zone* zone) {
  return gc::GetAllocSize(zone, this);
}

void SparseElements::traceEntries(JSTracer* trc) {
  Entry* e = entries();
  for (uint32_t i = 0; i < length_; i++) {
    if (!e[i].isRemoved()) {
      TraceManuallyBarrieredEdge(trc, &e[i].value, "sparse element");
    }
  }
}
