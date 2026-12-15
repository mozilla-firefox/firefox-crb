/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "AnimationPerformanceWarning.h"

#include <iterator>

#include "nsContentUtils.h"

namespace mozilla {

struct AnimationPerformanceWarningMessage {
  AnimationPerformanceWarning::Type mType;
  const char* mL10nId;
  // Names of the integer parameters stored in mParams, in order.
  const char* mArgNames[6];
};

static constexpr AnimationPerformanceWarningMessage kWarningMessages[] = {
    {AnimationPerformanceWarning::Type::ContentTooLarge,
     "layout-compositor-animation-warning-content-too-large",
     {"frameWidth", "frameHeight", "viewportLimitWidth", "viewportLimitHeight",
      "absoluteLimitWidth", "absoluteLimitHeight"}},
    {AnimationPerformanceWarning::Type::ContentTooLargeArea,
     "layout-compositor-animation-warning-content-too-large-area",
     {"frameArea", "limitArea"}},
    {AnimationPerformanceWarning::Type::NonScalingStroke,
     "layout-compositor-animation-warning-non-scaling-stroke",
     {}},
    {AnimationPerformanceWarning::Type::TransformSVG,
     "layout-compositor-animation-warning-transform-svg",
     {}},
    {AnimationPerformanceWarning::Type::TransformFrameInactive,
     "layout-compositor-animation-warning-transform-frame-inactive",
     {}},
    {AnimationPerformanceWarning::Type::TransformIsBlockedByImportantRules,
     "layout-compositor-animation-warning-transform-blocked-by-important-rules",
     {}},
    {AnimationPerformanceWarning::Type::OpacityFrameInactive,
     "layout-compositor-animation-warning-opacity-frame-inactive",
     {}},
    {AnimationPerformanceWarning::Type::HasRenderingObserver,
     "layout-compositor-animation-warning-has-rendering-observer",
     {}},
    {AnimationPerformanceWarning::Type::HasCurrentColor,
     "layout-compositor-animation-warning-has-current-color",
     {}},
    {AnimationPerformanceWarning::Type::MaybeAnchorOrAncestorOf,
     "layout-compositor-animation-warning-maybe-anchor-or-ancestor-of",
     {}},
};

bool AnimationPerformanceWarning::ToLocalizedString(
    nsAString& aLocalizedString) const {
  MOZ_ASSERT(mType != Type::None, "Uninitialized type shouldn't be used");

  for (const AnimationPerformanceWarningMessage& message : kWarningMessages) {
    if (message.mType != mType) {
      continue;
    }

    AutoTArray<intl::FluentArg, 6> args;
    for (size_t i = 0; i < std::size(message.mArgNames) && message.mArgNames[i];
         ++i) {
      MOZ_DIAGNOSTIC_ASSERT(mParams && i < mParams->Length(),
                            "Missing parameter for warning");
      args.EmplaceBack(nsDependentCString(message.mArgNames[i]), (*mParams)[i]);
    }
    MOZ_ASSERT(args.Length() == (mParams ? mParams->Length() : 0),
               "Unexpected number of parameters");

    return NS_SUCCEEDED(nsContentUtils::FormatFluentString(
        dom::FluentResourceFile::LAYOUT, nsDependentCString(message.mL10nId),
        args, aLocalizedString));
  }

  return false;
}

}  // namespace mozilla
