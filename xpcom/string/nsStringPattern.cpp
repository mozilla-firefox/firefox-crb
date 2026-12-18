/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsStringPattern.h"

#include "unicode/utf8.h"
#include "nsCharTraits.h"

namespace {

// This implements the algorithm from https://research.swtch.com/glob.
// The implementation is inspired by Chromium's MatchPattern, introduced at
// https://source.chromium.org/chromium/chromium/src/+/de432102b73600e23ef0a93ac378db19cb13cab4
// Unlike Chromium, our version of `?` has the standard matching behavior,
// and matches "exactly one" instead of "at most one" character.
//
// It's more complicated than the article's version because it needs to
// support escaping and unicode. The article sets nextNx = nx + 1 even at the
// end of the string, which is safe because characters are one byte wide. Ours
// vary in width, so advancing means decoding with aNext, which would read past
// aStringEnd. Instead, a null stringNext means "no restart".
template <typename CHAR, typename NEXT>
constexpr bool MatchPatternT(const CHAR* aString, const CHAR* aStringEnd,
                             const CHAR* aPattern, const CHAR* aPatternEnd,
                             NEXT aNext) {
  const CHAR* patternNext = aPattern;
  const CHAR* stringNext = nullptr;
  const CHAR* string = aString;
  const CHAR* pattern = aPattern;

  while (pattern < aPatternEnd || string < aStringEnd) {
    if (pattern < aPatternEnd) {
      bool escaped = false;
      if (*pattern == '\\' && pattern + 1 < aPatternEnd) {
        ++pattern;
        escaped = true;
      }
      if (!escaped && *pattern == '?') {
        // Match any single character.
        if (string < aStringEnd) {
          ++pattern;
          aNext(&string, aStringEnd);
          continue;
        }
      } else if (!escaped && *pattern == '*') {
        // Match zero or more characters. Start by skipping over the wildcard
        // and matching zero characters from string. If that fails, restart
        // and match one more character than the last attempt.
        patternNext = pattern;
        if (string < aStringEnd) {
          stringNext = string;
          aNext(&stringNext, aStringEnd);
        } else {
          stringNext = nullptr;
        }
        ++pattern;
        continue;
      } else if (string < aStringEnd) {
        // Match an ordinary character.
        const CHAR* patternTemp = pattern;
        const CHAR* stringTemp = string;
        char32_t patternChar = aNext(&patternTemp, aPatternEnd);
        char32_t stringChar = aNext(&stringTemp, aStringEnd);
        if (patternChar == stringChar) {
          pattern = patternTemp;
          string = stringTemp;
          continue;
        }
      }
    }
    // Failed to match a character. Restart if possible.
    if (stringNext) {
      pattern = patternNext;
      string = stringNext;
      continue;
    }
    return false;
  }
  return true;
}

struct NextCharUTF8 {
  char32_t operator()(const char** aPtr, const char* aEnd) const {
    char32_t c;
    int32_t offset = 0;
    U8_NEXT_OR_FFFD(reinterpret_cast<const uint8_t*>(*aPtr), offset,
                    aEnd - *aPtr, c);
    *aPtr += offset;
    return c;
  }
};

struct NextCharUTF16 {
  char32_t operator()(const char16_t** aPtr, const char16_t* aEnd) const {
    // This matches the behaviour of ICU's U16_NEXT_OR_FFFD
    char16_t c = **aPtr;
    (*aPtr)++;

    if (IS_SURROGATE(c)) {
      // Check if this is a high surrogate that could be part of a surrogate
      // pair
      if (NS_IS_HIGH_SURROGATE(c) && *aPtr < aEnd) {
        char16_t c2 = **aPtr;
        if (NS_IS_LOW_SURROGATE(c2)) {
          (*aPtr)++;
          return SURROGATE_TO_UCS4(c, c2);
        }
      }
      // unpaired surrogate
      return 0xfffd;
    }

    return c;
  }
};

}  // namespace

bool MatchPattern(const nsACString& aString, const nsACString& aPattern) {
  return MatchPatternT(aString.BeginReading(), aString.EndReading(),
                       aPattern.BeginReading(), aPattern.EndReading(),
                       NextCharUTF8());
}

bool MatchPattern(const nsAString& aString, const nsAString& aPattern) {
  return MatchPatternT(aString.BeginReading(), aString.EndReading(),
                       aPattern.BeginReading(), aPattern.EndReading(),
                       NextCharUTF16());
}
