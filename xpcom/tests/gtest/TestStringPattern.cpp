/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "nsStringPattern.h"
#include "nsString.h"
#include "gtest/gtest.h"

TEST(StringPattern, MatchPatternTest)
{
  // Basic wildcard tests
  EXPECT_TRUE(MatchPattern("www.google.com"_ns, "*.com"_ns));
  EXPECT_TRUE(MatchPattern("www.google.com"_ns, "*"_ns));
  EXPECT_FALSE(MatchPattern("www.google.com"_ns, "www*.g*.org"_ns));
  EXPECT_TRUE(MatchPattern("Hello"_ns, "H?l?o"_ns));
  EXPECT_FALSE(MatchPattern("www.google.com"_ns, "http://*))"_ns));
  EXPECT_FALSE(MatchPattern("www.msn.com"_ns, "*.COM"_ns));
  EXPECT_FALSE(MatchPattern("helloar"_ns, "hello*bar"_ns));
  EXPECT_FALSE(MatchPattern(u"helloar"_ns, u"hello*bar"_ns));



  EXPECT_FALSE(MatchPattern(u"foo"_ns, u"foo*bar"_ns));

  // Escape character tests
  EXPECT_TRUE(MatchPattern("Hello*1234"_ns, "He??o\\*1*"_ns));

  // Empty string tests
  EXPECT_FALSE(MatchPattern(""_ns, "*.*"_ns));
  EXPECT_TRUE(MatchPattern(""_ns, "*"_ns));
  EXPECT_TRUE(MatchPattern(""_ns, ""_ns));
  EXPECT_FALSE(MatchPattern("Hello"_ns, ""_ns));

  // Literal match tests
  EXPECT_TRUE(MatchPattern("Hello*"_ns, "Hello*"_ns));

  // Question mark tests
  EXPECT_TRUE(MatchPattern("abcd"_ns, "*???"_ns));
  EXPECT_FALSE(MatchPattern("abcd"_ns, "???"_ns));

  // Complex pattern tests
  EXPECT_TRUE(MatchPattern("abcb"_ns, "a*b"_ns));
  EXPECT_FALSE(MatchPattern("abcb"_ns, "a?b"_ns));

  // Test UTF-8 matching
  EXPECT_TRUE(MatchPattern("heart: \xe2\x99\xa0"_ns, "*\xe2\x99\xa0"_ns));
  EXPECT_TRUE(MatchPattern("heart: \xe2\x99\xa0."_ns, "heart: ?."_ns));
  EXPECT_TRUE(MatchPattern("hearts: \xe2\x99\xa0\xe2\x99\xa0"_ns, "*"_ns));

  // Malformed sequences decode to U+FFFD per the WHATWG Encoding Standard:
  // one U+FFFD per maximal subpart of a valid sequence.
  EXPECT_TRUE(MatchPattern("\xf4\x90\x80\x80"_ns, "????"_ns));
  EXPECT_TRUE(MatchPattern("a\xe2\x99"_ns, "a?"_ns));
  EXPECT_TRUE(MatchPattern("\xff"_ns, "\xef\xbf\xbd"_ns));
  EXPECT_TRUE(MatchPattern(u"a\xD800"_ns, u"a?"_ns));

  // Test UTF-16 character matching
  EXPECT_TRUE(MatchPattern(u"www.google.com"_ns, u"*.com"_ns));
  EXPECT_TRUE(MatchPattern(u"Hello*1234"_ns, u"He??o\\*1*"_ns));

  // Some test cases that might cause naive implementations to exhibit
  // exponential run time or fail
  EXPECT_TRUE(
      MatchPattern("Hello"_ns, "He********************************o"_ns));
  EXPECT_TRUE(MatchPattern("123456789012345678"_ns, "?????????????????*"_ns));
  EXPECT_TRUE(MatchPattern("aaaaaaaaaaab"_ns, "a*a*a*a*a*a*a*a*a*a*a*b"_ns));
}
