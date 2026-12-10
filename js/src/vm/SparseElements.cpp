/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*-
 * vim: set ts=8 sts=2 et sw=2 tw=80:
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "vm/SparseElements.h"

#include "gc/Barrier.h"
#include "gc/StoreBuffer.h"
#include "gc/Tracer.h"
#include "vm/JSObject.h"
#include "vm/NativeObject.h"

#include "gc/Allocator-inl.h"
#include "gc/StoreBuffer-inl.h"

using namespace js;

SparseElements::SparseElements(NativeObject* owner)
    : map_(BufferAllocPolicy(owner)) {}

/* static */
SparseElements* SparseElements::create(JSContext* cx, NativeObject* owner) {
  SparseElements* elements = gc::NewBuffer<SparseElementsBuffer>(owner, owner);
  if (!elements) {
    ReportOutOfMemory(cx);
    return nullptr;
  }
  return elements;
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

bool SparseElements::add(JSContext* cx, NativeObject* owner, uint32_t index,
                         PropertyFlags flags, const Value& value) {
  MOZ_ASSERT(!map_.has(index));
  if (!map_.putNew(index, Entry(flags, value))) {
    ReportOutOfMemory(cx);
    return false;
  }
  postBarrier(owner, value);
  return true;
}

void SparseElements::change(NativeObject* owner, uint32_t index,
                            PropertyFlags flags, const Value& value) {
  Map::Ptr p = map_.lookup(index);
  MOZ_ASSERT(p);
  preBarrier(p->value().value_);
  p->value().value_ = value;
  p->value().flags_ = flags;
  postBarrier(owner, value);
}

void SparseElements::setValue(NativeObject* owner, uint32_t index,
                              const Value& value) {
  Map::Ptr p = map_.lookup(index);
  MOZ_ASSERT(p);
  MOZ_ASSERT(p->value().flags_.isDataProperty());
  preBarrier(p->value().value_);
  p->value().value_ = value;
  postBarrier(owner, value);
}

void SparseElements::remove(uint32_t index) {
  Map::Ptr p = map_.lookup(index);
  MOZ_ASSERT(p);
  preBarrier(p->value().value_);
  map_.remove(p);
}

void SparseElements::clear() {
  for (Map::Iterator iter = map_.iter(); !iter.done(); iter.next()) {
    preBarrier(iter.get().value().value_);
  }
  map_.clearAndCompact();
  densifyCheckCount_ = 0;
}

size_t SparseElements::sizeOfIncludingThis(JS::Zone* zone) {
  return gc::GetAllocSize(zone, this) + SizeOfOwnedAllocs(map_, nullptr);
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
  for (Map::ModIterator iter = map_.modIter(); !iter.done(); iter.next()) {
    PropertyFlags& flags = iter.get().value().flags_;
    flags = flagsForFreezeOrSeal(flags, level);
  }
}

void SparseElements::trace(JSTracer* trc, NativeObject* owner) {
  TraceOwnedAllocs(trc, owner, map_, "SparseElements table");
  for (Map::ModIterator iter = map_.modIter(); !iter.done(); iter.next()) {
    TraceManuallyBarrieredEdge(trc, &iter.get().value().value_,
                               "sparse element");
  }
}
