/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsHtml5DependentLatin1Buffer_h
#define nsHtml5DependentLatin1Buffer_h

#include "mozilla/Attributes.h"
#include "mozilla/Span.h"

/**
 * The Latin1 counterpart of nsHtml5DependentUTF16Buffer for tokenizing
 * innerHTML and DOMParser input that was a Latin1 JS string.
 */
class MOZ_STACK_CLASS nsHtml5DependentLatin1Buffer {
 public:
  /**
   * Wraps a buffer without taking ownership. aToWrap MUST NOT go away or be
   * shortened while nsHtml5DependentLatin1Buffer is in use.
   */
  explicit nsHtml5DependentLatin1Buffer(
      mozilla::Span<const unsigned char> aToWrap)
      : mBuffer(const_cast<unsigned char*>(aToWrap.Elements())),
        mStart(0),
        mEnd(int32_t(aToWrap.Length())) {}

  int32_t getStart() { return mStart; }
  void setStart(int32_t aStart) { mStart = aStart; }
  unsigned char* getBuffer() { return mBuffer; }
  int32_t getEnd() { return mEnd; }
  bool hasMore() { return mStart < mEnd; }
  int32_t getLength() { return mEnd - mStart; }
  void adjust(bool aLastWasCR) {
    if (aLastWasCR && mBuffer[mStart] == '\n') {
      mStart++;
    }
  }

 private:
  unsigned char* const mBuffer;
  int32_t mStart;
  const int32_t mEnd;
};

#endif  // nsHtml5DependentLatin1Buffer_h
