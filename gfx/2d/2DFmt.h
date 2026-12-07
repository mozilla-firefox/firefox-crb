/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_gfx_2dFmt_h
#define mozilla_gfx_2dFmt_h

#include <fmt/base.h>

#include "mozilla/ToString.h"
#include "mozilla/gfx/BaseCoord.h"
#include "mozilla/gfx/BaseMargin.h"
#include "mozilla/gfx/BasePoint.h"
#include "mozilla/gfx/BasePoint3D.h"
#include "mozilla/gfx/BaseRect.h"
#include "mozilla/gfx/BaseSize.h"

// We shouldn't include <fmt/format.h> in generic header file and some template
// classes have various specialization for the number type. Therefore, we should
// define the formatter here and the users should include this.

namespace fmt {

template <class T, class Sub, typename Char>
struct formatter<mozilla::gfx::BaseCoord<T, Sub>, Char>
    : public fmt::formatter<std::string_view, Char> {
  using Coord = mozilla::gfx::BaseCoord<T, Sub>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Coord& aCoord, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aCoord));
  }
};

template <class T, class Sub, class Coord, typename Char>
struct formatter<mozilla::gfx::BaseMargin<T, Sub, Coord>, Char> {
  using Margin = mozilla::gfx::BaseMargin<T, Sub, Coord>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Margin& aMargin, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aMargin));
  }
};

template <class T, class Sub, class Coord, typename Char>
struct formatter<mozilla::gfx::BasePoint<T, Sub, Coord>, Char> {
  using Point = mozilla::gfx::BasePoint<T, Sub, Coord>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Point& aPoint, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aPoint));
  }
};

template <class T, class Sub, typename Char>
struct formatter<mozilla::gfx::BasePoint3D<T, Sub>, Char> {
  using Point3D = mozilla::gfx::BasePoint3D<T, Sub>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Point3D& aPoint3D, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aPoint3D));
  }
};

template <class T, class Sub, class Point, class SizeT, class MarginT,
          typename Char>
struct formatter<mozilla::gfx::BaseRect<T, Sub, Point, SizeT, MarginT>, Char> {
  using Rect = mozilla::gfx::BaseRect<T, Sub, Point, SizeT, MarginT>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Rect& aRect, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aRect));
  }
};

template <class T, class Sub, class Coord, typename Char>
struct formatter<mozilla::gfx::BaseSize<T, Sub, Coord>, Char> {
  using Size = mozilla::gfx::BaseSize<T, Sub, Coord>;
  template <typename ParseContext>
  FMT_CONSTEXPR auto parse(ParseContext& ctx) {
    return ctx.begin();
  }
  template <typename FormatContext>
  decltype(auto) format(const Size& aSize, FormatContext& ctx) const {
    return fmt::format_to(ctx.out(), "{}", mozilla::ToString(aSize));
  }
};

}  // namespace fmt

#endif  // #ifndef mozilla_gfx_2dFmt_h
