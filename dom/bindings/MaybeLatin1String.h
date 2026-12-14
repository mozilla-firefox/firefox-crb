/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_MaybeLatin1String_h
#define mozilla_dom_MaybeLatin1String_h

#include "js/TypeDecls.h"
#include "mozilla/Assertions.h"
#include "mozilla/Attributes.h"
#include "mozilla/RefPtr.h"
#include "mozilla/StringBuffer.h"
#include "mozilla/dom/nsAStringOrLatin1.h"
#include "nsString.h"

struct JSContext;
class JSString;

namespace mozilla::dom {

/**
 * The binding representation of a [MaybeLatin1] DOMString. A JS string whose
 * characters are Latin1 is flattened into Latin1 storage, in which each byte
 * is a code point in the range U+0000 to U+00FF. Other JS strings are
 * flattened into UTF-16 storage.
 *
 * The object shares the memory layout of nsAString and nsACString, so it can
 * be viewed as a const nsAString or as a const nsACString of Latin1 depending
 * on StringClassFlags::MAYBE_LATIN1_IS_LATIN1. The data is in an inline buffer
 * or in a StringBuffer, which may be shared with the JS string.
 */
class MOZ_STACK_CLASS MaybeLatin1String {
  using DataFlags = mozilla::detail::StringDataFlags;
  using ClassFlags = mozilla::detail::StringClassFlags;

 public:
  MaybeLatin1String()
      : mData(mInlineStorage),
        mLength(0),
        mDataFlags(DataFlags::TERMINATED),
        mClassFlags(ClassFlags::NULL_TERMINATED) {
    mInlineStorage[0] = 0;
    mInlineStorage[1] = 0;
  }

  ~MaybeLatin1String() { ReleaseData(); }

  MaybeLatin1String(const MaybeLatin1String&) = delete;
  MaybeLatin1String& operator=(const MaybeLatin1String&) = delete;

  bool IsLatin1() const {
    return !!(mClassFlags & ClassFlags::MAYBE_LATIN1_IS_LATIN1);
  }

  bool IsVoid() const { return !!(mDataFlags & DataFlags::VOIDED); }

  const nsAString& UTF16() const {
    MOZ_ASSERT(!IsLatin1());
    return *reinterpret_cast<const nsAString*>(this);
  }

  const nsACString& Latin1() const {
    MOZ_ASSERT(IsLatin1());
    return *reinterpret_cast<const nsACString*>(this);
  }

  MOZ_IMPLICIT operator nsAStringOrLatin1() const {
    if (IsLatin1()) {
      return nsAStringOrLatin1::FromLatin1(Latin1());
    }
    return nsAStringOrLatin1(UTF16());
  }

  /**
   * Shares aBuffer, which holds aLength UTF-16 code units followed by a
   * terminator.
   */
  void AssignUTF16Buffer(StringBuffer* aBuffer, uint32_t aLength) {
    RefPtr<StringBuffer> buffer = aBuffer;
    Truncate();
    AdoptBuffer(buffer.forget(), aLength);
  }

  /**
   * Shares aBuffer, which holds aLength Latin1 code units followed by a
   * terminator.
   */
  void AssignLatin1Buffer(StringBuffer* aBuffer, uint32_t aLength) {
    RefPtr<StringBuffer> buffer = aBuffer;
    Truncate();
    mClassFlags |= ClassFlags::MAYBE_LATIN1_IS_LATIN1;
    AdoptBuffer(buffer.forget(), aLength);
  }

  /**
   * Shares the StringBuffer of aString if it has one and copies otherwise.
   */
  void AssignUTF16(const nsAString& aString);

  /**
   * Like AssignUTF16() but aString is Latin1: each byte is a code point in
   * the range U+0000 to U+00FF.
   */
  void AssignLatin1(const nsACString& aString);

  // The methods below are for the bindings.

  void Truncate() {
    ReleaseData();
    mData = mInlineStorage;
    mInlineStorage[0] = 0;
    mInlineStorage[1] = 0;
    mLength = 0;
    mDataFlags = DataFlags::TERMINATED;
    mClassFlags = ClassFlags::NULL_TERMINATED;
  }

  void SetIsVoid(bool aVoid) {
    Truncate();
    if (aVoid) {
      mData = nsCharTraits<char16_t>::sEmptyBuffer;
      mDataFlags |= DataFlags::VOIDED;
    }
  }

  template <int N>
  void AssignLiteral(const char16_t (&aData)[N]) {
    Truncate();
    mData = const_cast<char16_t*>(aData);
    mLength = N - 1;
    mDataFlags = DataFlags::TERMINATED | DataFlags::LITERAL;
  }

  friend bool AssignJSString(JSContext* aCx, MaybeLatin1String& aDest,
                             JSString* aSrc);

 private:
  template <typename CharT>
  friend struct MaybeLatin1StringAssigner;

  // Returns storage for aLength code units plus the terminator, or null on
  // OOM. Expects the object to be empty.
  template <typename CharT>
  CharT* Reserve(size_t aLength);

  template <typename CharT>
  void AssignCopy(const nsTSubstring<CharT>& aString);

  void AdoptBuffer(already_AddRefed<StringBuffer> aBuffer, uint32_t aLength) {
    mData = aBuffer.take()->Data();
    mLength = aLength;
    mDataFlags =
        DataFlags::STRINGBUFFER | DataFlags::OWNED | DataFlags::TERMINATED;
  }

  void ReleaseData() {
    if ((mDataFlags & (DataFlags::STRINGBUFFER | DataFlags::OWNED)) ==
        (DataFlags::STRINGBUFFER | DataFlags::OWNED)) {
      StringBuffer::FromData(mData)->Release();
    }
  }

  // These have to match the layout of nsTStringRepr.
  void* mData;
  uint32_t mLength;
  DataFlags mDataFlags;
  ClassFlags mClassFlags;

  static constexpr size_t kInlineStorageBytes = 128;
  alignas(char16_t) unsigned char mInlineStorage[kInlineStorageBytes];
};

/**
 * Flattens aSrc into aDest without inflating Latin1 to UTF-16.
 */
bool AssignJSString(JSContext* aCx, MaybeLatin1String& aDest, JSString* aSrc);

}  // namespace mozilla::dom

namespace xpc {

/**
 * Converts aString to a JS string, sharing its StringBuffer if it has one.
 */
[[nodiscard]] bool NonVoidStringToJsval(
    JSContext* aCx, const mozilla::dom::MaybeLatin1String& aString,
    JS::MutableHandle<JS::Value> aRval);

/**
 * Like NonVoidStringToJsval() but converts a void string to null.
 */
[[nodiscard]] bool StringToJsval(JSContext* aCx,
                                 const mozilla::dom::MaybeLatin1String& aString,
                                 JS::MutableHandle<JS::Value> aRval);

}  // namespace xpc

#endif  // mozilla_dom_MaybeLatin1String_h
