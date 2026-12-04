/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#ifndef mozilla_css_StylePreloadKind_h
#define mozilla_css_StylePreloadKind_h

#include <stdint.h>

namespace mozilla::css {

enum class StylePreloadKind : uint8_t {
  // Not a preload.
  None,
  // An speculative load from the parser for a <link rel="stylesheet"> or
  // @import stylesheet.
  FromParser,
  // A preload (speculative or not) for a <link rel="preload" as="style">
  // element.
  FromLinkRelPreloadElement,
  // A preload for a "Link" rel=preload response header, or for a
  // <link rel=preload> the parent found in the document.
  FromLinkRelPreloadHeader,
  // A preload from an early-hints header.
  FromEarlyHintsHeader,
  // A preload started by the parent for a render-blocking stylesheet in the
  // document, consumed like FromEarlyHintsHeader but prioritized like the
  // stylesheet's own load.
  FromEarlyHintsStylesheet,
};

inline bool IsLinkRelPreloadOrEarlyHint(StylePreloadKind aKind) {
  return aKind == StylePreloadKind::FromLinkRelPreloadElement ||
         aKind == StylePreloadKind::FromLinkRelPreloadHeader ||
         aKind == StylePreloadKind::FromEarlyHintsHeader ||
         aKind == StylePreloadKind::FromEarlyHintsStylesheet;
}

inline bool ShouldAssumeStandardsMode(StylePreloadKind aKind) {
  switch (aKind) {
    case StylePreloadKind::FromLinkRelPreloadHeader:
    case StylePreloadKind::FromEarlyHintsHeader:
    case StylePreloadKind::FromEarlyHintsStylesheet:
      // For header preloads we guess non-quirks, because otherwise it is
      // useless for modern pages.
      //
      // Link element preload is generally good because the speculative html
      // parser deals with quirks mode properly.
      return true;
    case StylePreloadKind::None:
    case StylePreloadKind::FromParser:
    case StylePreloadKind::FromLinkRelPreloadElement:
      break;
  }
  return false;
}

}  // namespace mozilla::css

#endif  // mozilla_css_StylePreloadKind_h
