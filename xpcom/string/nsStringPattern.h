/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef nsStringPattern_h___
#define nsStringPattern_h___

#include "nsAString.h"

/**
 * Returns true if the |aString| matches the |aPattern|. The pattern
 * string can contain wildcards like * and ?.
 *
 * The backslash character (\) is an escape character for * and ?.
 * ? matches 0 or 1 character, while * matches 0 or more characters.
 *
 * Examples:
 *   MatchPattern("www.google.com", "*.com") -> true
 *   MatchPattern("Hello", "H?l?o") -> true
 *   MatchPattern("Hello*1234", "He??o\\*1*") -> true (escaped *)
 *
 * @param aString The string to match against the pattern
 * @param aPattern The pattern string containing wildcards
 * @return true if the string matches the pattern, false otherwise
 */
bool MatchPattern(const nsACString& aString, const nsACString& aPattern);
bool MatchPattern(const nsAString& aString, const nsAString& aPattern);

#endif  // nsStringPattern_h___
