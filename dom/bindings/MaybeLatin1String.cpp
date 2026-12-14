/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "mozilla/dom/MaybeLatin1String.h"

#include <cstddef>

#include "js/String.h"
#include "xpcpublic.h"

namespace mozilla::dom {

#ifdef __clang__
#  pragma clang diagnostic push
#  pragma clang diagnostic ignored "-Winvalid-offsetof"
#endif

namespace {

// Gives access to the offsets of the protected members of nsTStringRepr.
template <typename CharT>
class StringLayout : public nsTString<CharT> {
 public:
  static constexpr size_t DataOffset() { return offsetof(StringLayout, mData); }
  static constexpr size_t LengthOffset() {
    return offsetof(StringLayout, mLength);
  }
  static constexpr size_t DataFlagsOffset() {
    return offsetof(StringLayout, mDataFlags);
  }
  static constexpr size_t ClassFlagsOffset() {
    return offsetof(StringLayout, mClassFlags);
  }
};

}  // namespace

template <typename CharT>
struct MaybeLatin1StringAssigner {
  static_assert(sizeof(nsTSubstring<CharT>) ==
                offsetof(MaybeLatin1String, mInlineStorage));
  static_assert(StringLayout<CharT>::DataOffset() ==
                offsetof(MaybeLatin1String, mData));
  static_assert(StringLayout<CharT>::LengthOffset() ==
                offsetof(MaybeLatin1String, mLength));
  static_assert(StringLayout<CharT>::DataFlagsOffset() ==
                offsetof(MaybeLatin1String, mDataFlags));
  static_assert(StringLayout<CharT>::ClassFlagsOffset() ==
                offsetof(MaybeLatin1String, mClassFlags));

  MaybeLatin1String& mDest;

  // For XPCStringConvert, which shares string buffers and literals with JS
  // strings via these methods.
  void Assign(StringBuffer* aBuffer, size_t aLength) {
    aBuffer->AddRef();
    mDest.mData = aBuffer->Data();
    mDest.mLength = uint32_t(aLength);
    mDest.mDataFlags = MaybeLatin1String::DataFlags::STRINGBUFFER |
                       MaybeLatin1String::DataFlags::OWNED |
                       MaybeLatin1String::DataFlags::TERMINATED;
  }

  void AssignLiteral(const CharT* aData, size_t aLength) {
    mDest.mData = const_cast<CharT*>(aData);
    mDest.mLength = uint32_t(aLength);
    mDest.mDataFlags = MaybeLatin1String::DataFlags::LITERAL |
                       MaybeLatin1String::DataFlags::TERMINATED;
  }
};
#ifdef __clang__
#  pragma clang diagnostic pop
#endif

template <typename CharT>
CharT* MaybeLatin1String::Reserve(size_t aLength) {
  MOZ_ASSERT(mData == mInlineStorage && !mLength);
  static_assert(JS::MaxStringLength < (1 << 30),
                "Shouldn't overflow in the size computation");
  CharT* data;
  if (aLength < kInlineStorageBytes / sizeof(CharT)) {
    data = reinterpret_cast<CharT*>(mInlineStorage);
  } else {
    RefPtr<StringBuffer> buffer =
        StringBuffer::Alloc((aLength + 1) * sizeof(CharT));
    if (!buffer) {
      return nullptr;
    }
    data = static_cast<CharT*>(buffer.forget().take()->Data());
    mData = data;
    mDataFlags =
        DataFlags::STRINGBUFFER | DataFlags::OWNED | DataFlags::TERMINATED;
  }
  data[aLength] = 0;
  mLength = uint32_t(aLength);
  return data;
}

template <typename CharT>
void MaybeLatin1String::AssignCopy(const nsTSubstring<CharT>& aString) {
  uint32_t length = aString.Length();
  if (mData == mInlineStorage || (mDataFlags & DataFlags::OWNED)) {
    uintptr_t srcBegin = uintptr_t(aString.BeginReading());
    uintptr_t srcEnd = srcBegin + size_t(length) * sizeof(CharT);
    uintptr_t ownBegin = uintptr_t(mData);
    uintptr_t ownEnd = ownBegin + size_t(mLength) * (IsLatin1() ? 1 : 2);
    MOZ_RELEASE_ASSERT(srcEnd <= ownBegin || ownEnd <= srcBegin,
                       "Overlapping assignment is not supported");
  }
  Truncate();
  if (sizeof(CharT) == 1) {
    mClassFlags |= ClassFlags::MAYBE_LATIN1_IS_LATIN1;
  }
  CharT* data = Reserve<CharT>(length);
  if (!data) {
    NS_ABORT_OOM((size_t(length) + 1) * sizeof(CharT));
  }
  memcpy(data, aString.BeginReading(), length * sizeof(CharT));
}

void MaybeLatin1String::AssignUTF16(const nsAString& aString) {
  if (aString.IsVoid()) {
    SetIsVoid(true);
    return;
  }
  if (StringBuffer* buffer = aString.GetStringBuffer()) {
    AssignUTF16Buffer(buffer, aString.Length());
    return;
  }
  if (aString.IsLiteral()) {
    Truncate();
    MaybeLatin1StringAssigner<char16_t>{*this}.AssignLiteral(
        aString.BeginReading(), aString.Length());
    return;
  }
  AssignCopy(aString);
}

void MaybeLatin1String::AssignLatin1(const nsACString& aString) {
  if (aString.IsVoid()) {
    SetIsVoid(true);
    return;
  }
  if (StringBuffer* buffer = aString.GetStringBuffer()) {
    AssignLatin1Buffer(buffer, aString.Length());
    return;
  }
  if (aString.IsLiteral()) {
    Truncate();
    mClassFlags |= ClassFlags::MAYBE_LATIN1_IS_LATIN1;
    MaybeLatin1StringAssigner<char>{*this}.AssignLiteral(aString.BeginReading(),
                                                         aString.Length());
    return;
  }
  AssignCopy(aString);
}

bool AssignJSString(JSContext* aCx, MaybeLatin1String& aDest, JSString* aSrc) {
  aDest.Truncate();
  size_t length = JS::GetStringLength(aSrc);
  if (JS::StringHasLatin1Chars(aSrc)) {
    aDest.mClassFlags |= MaybeLatin1String::ClassFlags::MAYBE_LATIN1_IS_LATIN1;
    MaybeLatin1StringAssigner<char> assigner{aDest};
    if (XPCStringConvert::MaybeAssignLatin1StringChars(aSrc, length,
                                                       assigner)) {
      return true;
    }
    char* data = aDest.Reserve<char>(length);
    if (!data) {
      JS_ReportOutOfMemory(aCx);
      return false;
    }
    return JS::LossyCopyStringChars(aCx, data, aSrc, length);
  }
  MaybeLatin1StringAssigner<char16_t> assigner{aDest};
  if (XPCStringConvert::MaybeAssignUCStringChars(aSrc, length, assigner)) {
    return true;
  }
  char16_t* data = aDest.Reserve<char16_t>(length);
  if (!data) {
    JS_ReportOutOfMemory(aCx);
    return false;
  }
  return JS::CopyStringChars(aCx, data, aSrc, length);
}

}  // namespace mozilla::dom

namespace xpc {

bool NonVoidStringToJsval(JSContext* aCx,
                          const mozilla::dom::MaybeLatin1String& aString,
                          JS::MutableHandle<JS::Value> aRval) {
  if (aString.IsLatin1()) {
    return NonVoidLatin1StringToJsval(aCx, aString.Latin1(), aRval);
  }
  return NonVoidStringToJsval(aCx, aString.UTF16(), aRval);
}

bool StringToJsval(JSContext* aCx,
                   const mozilla::dom::MaybeLatin1String& aString,
                   JS::MutableHandle<JS::Value> aRval) {
  if (aString.IsVoid()) {
    aRval.setNull();
    return true;
  }
  return NonVoidStringToJsval(aCx, aString, aRval);
}

}  // namespace xpc
