/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsMaybeWideString_h
#define nsMaybeWideString_h

#include "nsString.h"

namespace mozilla::detail {

// Helper type for working with a nsString type which may or may not be holding
// wide characters. Uses an internal class flag to distinguish between variants
// with an internal union.
template <typename Wide, typename Byte>
class nsTMaybeWideString {
 public:
  using size_type = size_t;

  using ClassFlags = StringClassFlags;
  using DataFlags = StringDataFlags;

  using WideType = Wide;
  using ByteType = Byte;

  static_assert(
      std::is_base_of_v<mozilla::detail::nsTStringRepr<char16_t>, Wide>);
  static_assert(std::is_base_of_v<mozilla::detail::nsTStringRepr<char>, Byte>);

  struct WideTag {};
  struct ByteTag {};

  nsTMaybeWideString() : mByte() {}

  template <typename... Args>
  explicit nsTMaybeWideString(const WideTag&, Args&&... aArgs)
      : mWide(std::forward<Args>(aArgs)...) {}
  template <typename... Args>
  explicit nsTMaybeWideString(const ByteTag&, Args&&... aArgs)
      : mByte(std::forward<Args>(aArgs)...) {}

  // NOTE: These can be implemented, but it'll be somewhat tedious to write out
  // the conditions and cases.
  nsTMaybeWideString(const nsTMaybeWideString& aOther) = delete;
  nsTMaybeWideString& operator=(const nsTMaybeWideString&) = delete;

  // Does this nsMaybeWideString hold a wide or narrow string?
  bool IsWide() const {
    // FIXME: Make this violate aliasing less.
    return !!(mCommonPrefix.mClassFlags & ClassFlags::WIDE_CHARS);
  }
  bool IsByte() const { return !IsWide(); }

  size_type Length() const { return mCommonPrefix.mLength; }
  bool IsEmpty() const { return Length() == 0; }

  DataFlags GetDataFlags() const { return mCommonPrefix.mDataFlags; }

  bool IsLiteral() const { return !!(GetDataFlags() & DataFlags::LITERAL); }

  bool IsVoid() const { return !!(GetDataFlags() & DataFlags::VOIDED); }

  bool IsTerminated() const {
    return !!(GetDataFlags() & DataFlags::TERMINATED);
  }

  // Read the value as a wide string.
  const WideType& AsWide() const {
    MOZ_ASSERT(IsWide());
    return mWide;
  }
  WideType& AsWide() {
    MOZ_ASSERT(IsWide());
    return mWide;
  }

  const ByteType& AsByte() const {
    MOZ_ASSERT(IsByte());
    return mByte;
  }
  ByteType& AsByte() {
    MOZ_ASSERT(IsByte());
    return mByte;
  }

  template <typename U>
  void AssignWide(U&& aWide) {
    if (IsByte()) {
      mByte.~ByteType();
      new (&mWide) WideType(std::forward<U>(aWide));
    } else {
      mWide = std::forward<U>(aWide);
    }
  }

  template <typename U>
  void AssignByte(U&& aByte) {
    if (IsWide()) {
      mWide.~WideType();
      new (&mByte) ByteType(std::forward<U>(aByte));
    } else {
      mByte = std::forward<U>(aByte);
    }
  }

  // An efficient comparison with known ASCII which can be used in common code.
  bool EqualsASCII(const char* aData, size_type aLen) const {
    return IsWide() ? AsWide().EqualsASCII(aData, aLen)
                    : AsByte().EqualsASCII(aData, aLen);
  }
  bool EqualsASCII(const char* aData) const {
    return IsWide() ? AsWide().EqualsASCII(aData) : AsByte().EqualsASCII(aData);
  }

  ~nsTMaybeWideString() {
    if (IsByte()) {
      mByte.~ByteType();
    } else {
      mWide.~WideType();
    }
  }

 private:
  // This type is exclusively used for when the common prefix of either type
  // needs to be accessed, and is never the active variant of the union.
  //
  // FIXME: Currently there is no common base type between wide and narrow
  // strings, and introducing one is difficult due to large amounts of legacy
  // code directly naming `mData` and `mLength`.
  struct CommonPrefix {
    void* mData;
    uint32_t mLength;
    DataFlags mDataFlags;
    const ClassFlags mClassFlags;

    static constexpr nsTStringReprOffsets Offsets() {
      return {
          .mDataOffset = offsetof(CommonPrefix, mData),
          .mLengthOffset = offsetof(CommonPrefix, mLength),
          .mDataFlagsOffset = offsetof(CommonPrefix, mDataFlags),
          .mClassFlagsOffset = offsetof(CommonPrefix, mClassFlags),
      };
    }
  };
  static_assert(CommonPrefix::Offsets() == nsTStringRepr<char>::Offsets());
  static_assert(CommonPrefix::Offsets() == nsTStringRepr<char16_t>::Offsets());

  union {
    CommonPrefix mCommonPrefix;
    Wide mWide;
    Byte mByte;
  };
};

}  // namespace mozilla::detail

using nsMaybeWideString =
    mozilla::detail::nsTMaybeWideString<nsString, nsCString>;

template <size_t N>
using nsMaybeWideAutoStringN =
    mozilla::detail::nsTMaybeWideString<nsAutoStringN<N>,
                                        nsAutoCStringN<N * 2>>;

using nsMaybeWideAutoString =
    nsMaybeWideAutoStringN<AutoStringDefaultStorageSize>;

#endif  // nsMaybeWideString_h
