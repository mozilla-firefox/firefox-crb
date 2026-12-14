/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_dom_nsAStringOrLatin1_h
#define mozilla_dom_nsAStringOrLatin1_h

#include <type_traits>
#include <utility>

#include "mozilla/Assertions.h"
#include "mozilla/Attributes.h"
#include "mozilla/Span.h"
#include "nsString.h"

namespace mozilla::dom {

/**
 * A non-owning reference to either a UTF-16 string or a Latin1 string. In
 * the Latin1 case, each byte of the nsACString is a code point in the range
 * U+0000 to U+00FF. This allows a JS string that was Latin1 to reach the
 * HTML parser without being inflated to UTF-16 first.
 *
 * The referenced string must outlive this object.
 */
class MOZ_STACK_CLASS nsAStringOrLatin1 {
 public:
  MOZ_IMPLICIT nsAStringOrLatin1(const nsAString& aUTF16 MOZ_LIFETIME_BOUND)
      : mUTF16(&aUTF16), mIsLatin1(false) {}

  // For types like FakeString that have a conversion operator to
  // const nsAString&. Conversions that would create a temporary string are
  // excluded, because the temporary would not outlive the constructor.
  template <typename T, typename = decltype(std::declval<const T&>()
                                                .operator const nsAString&())>
  MOZ_IMPLICIT nsAStringOrLatin1(const T& aUTF16 MOZ_LIFETIME_BOUND)
      : nsAStringOrLatin1(aUTF16.operator const nsAString&()) {}

  static nsAStringOrLatin1 FromLatin1(
      const nsACString& aLatin1 MOZ_LIFETIME_BOUND) {
    return nsAStringOrLatin1(&aLatin1);
  }

  bool IsLatin1() const { return mIsLatin1; }

  size_t Length() const {
    return mIsLatin1 ? mLatin1->Length() : mUTF16->Length();
  }

  bool IsEmpty() const { return !Length(); }

  const nsAString& UTF16() const {
    MOZ_ASSERT(!mIsLatin1);
    return *mUTF16;
  }

  const nsACString& Latin1() const {
    MOZ_ASSERT(mIsLatin1);
    return *mLatin1;
  }

  Span<const unsigned char> Latin1Span() const {
    MOZ_ASSERT(mIsLatin1);
    return Span(reinterpret_cast<const unsigned char*>(mLatin1->BeginReading()),
                mLatin1->Length());
  }

  /**
   * Copies the string to aOut as UTF-16.
   */
  void AssignTo(nsAString& aOut) const {
    if (mIsLatin1) {
      // Despite its name, CopyASCIItoUTF16 converts from Latin1.
      CopyASCIItoUTF16(*mLatin1, aOut);
      return;
    }
    aOut.Assign(*mUTF16);
  }

 private:
  explicit nsAStringOrLatin1(const nsACString* aLatin1)
      : mLatin1(aLatin1), mIsLatin1(true) {}

  union {
    const nsAString* mUTF16;
    const nsACString* mLatin1;
  };
  // Tagging the pointer or reading the class flags of the referenced string
  // instead of having this boolean was measured not to be worth the
  // complication.
  bool mIsLatin1;
};

static_assert(std::is_trivially_copyable_v<nsAStringOrLatin1>);

}  // namespace mozilla::dom

#endif  // mozilla_dom_nsAStringOrLatin1_h
