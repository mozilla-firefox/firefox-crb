/* -*- Mode: C++; tab-width: 8; indent-tabs-mode: nil; c-basic-offset: 2 -*- */
/* vim: set ts=8 sts=2 et sw=2 tw=80: */
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_ipc_TaintedFields_h
#define mozilla_ipc_TaintedFields_h

#include <type_traits>
#include <utility>

#include "mozilla/Maybe.h"
#include "mozilla/Result.h"
#include "mozilla/ResultVariant.h"
#include "mozilla/Tainting.h"
#include "mozilla/UniquePtr.h"
#include "nsString.h"
#include "nsTArray.h"

/*
 * For every IPDL struct or union |Foo| which contains [Tainted] data, IPDL
 * generates an abstract |FooValidator| class and the function
 *
 *   Result<Ok, nsCString> ValidateTaintedFields(Tainted<const Foo&>,
 *                                               FooValidator&);
 *
 * which checks every tainted member of a |Foo| in place.
 *
 * The functions below build on it to consume a tainted message parameter:
 * they validate every tainted member using |aValidator|, and return the
 * untainted value if all of them are valid. Otherwise they return the path of
 * the member which failed to validate.
 */

namespace mozilla {

template <typename T, typename V>
  requires(!std::is_reference_v<T>)
[[nodiscard]] Result<T, nsCString> ValidateTaintedFields(Tainted<T>&& aTainted,
                                                         V& aValidator) {
  T& value = aTainted.Coerce();
  MOZ_TRY(ValidateTaintedFields(Tainted<const T&>(value), aValidator));
  return std::move(value);
}

template <typename T, typename V>
[[nodiscard]] Result<nsTArray<T>, nsCString> ValidateTaintedFields(
    Tainted<nsTArray<T>>&& aTainted, V& aValidator) {
  nsTArray<T>& value = aTainted.Coerce();
  for (const T& element : value) {
    MOZ_TRY(ValidateTaintedFields(Tainted<const T&>(element), aValidator));
  }
  return std::move(value);
}

template <typename T, typename V>
[[nodiscard]] Result<Maybe<T>, nsCString> ValidateTaintedFields(
    Tainted<Maybe<T>>&& aTainted, V& aValidator) {
  Maybe<T>& value = aTainted.Coerce();
  if (value) {
    MOZ_TRY(ValidateTaintedFields(Tainted<const T&>(*value), aValidator));
  }
  return std::move(value);
}

template <typename T, typename V>
[[nodiscard]] Result<UniquePtr<T>, nsCString> ValidateTaintedFields(
    Tainted<UniquePtr<T>>&& aTainted, V& aValidator) {
  UniquePtr<T>& value = aTainted.Coerce();
  if (value) {
    MOZ_TRY(ValidateTaintedFields(Tainted<const T&>(*value), aValidator));
  }
  return std::move(value);
}

}  // namespace mozilla

#endif  // mozilla_ipc_TaintedFields_h
