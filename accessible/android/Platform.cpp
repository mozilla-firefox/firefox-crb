/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "Platform.h"

#include "DocAccessibleWrap.h"
#include "SessionAccessibility.h"
#include "TextLeafRange.h"
#include "mozilla/a11y/RemoteAccessible.h"
#include "mozilla/intl/FluentArg.h"
#include "nsAccessibilityService.h"
#include "nsContentUtils.h"
#include "nsGkAtoms.h"
#include "nsIAccessibleEvent.h"
#include "nsIAccessiblePivot.h"

using namespace mozilla;
using namespace mozilla::a11y;

constinit static nsTHashMap<nsStringHashKey, nsString> sLocalizedStrings;
constinit static nsTHashMap<role, nsString> sLocalizedRoles;
constinit static nsTHashMap<nsStaticAtom*, nsString> sLocalizedLandmarks;

static const nsString* PreloadString(
    const nsAString& aToken, const nsACString& aL10nId,
    const nsTArray<intl::FluentArg>& aArgs = {}) {
  nsString localized;
  if (NS_FAILED(nsContentUtils::FormatFluentString(
          dom::FluentResourceFile::DOM_ACCESSIBLE, aL10nId, aArgs,
          localized))) {
    return nullptr;
  }
  return &sLocalizedStrings.InsertOrUpdate(aToken, std::move(localized));
}

void a11y::PlatformInit() {
  PreloadString(u"stateRequired"_ns, "a11y-android-state-required"_ns);
  PreloadString(u"statePartiallyChecked"_ns,
                "a11y-android-state-partially-checked"_ns);

  for (int32_t level = 1; level <= 6; level++) {
    nsAutoString token;
    token.AppendPrintf("heading-%d", level);
    AutoTArray<intl::FluentArg, 1> args;
    args.AppendElement(intl::FluentArg("level"_ns, level));
    PreloadString(token, "a11y-android-heading-level"_ns, args);
  }

  struct RoleString {
    role mRole;
    nsLiteralCString mL10nId;
    nsStaticAtom* mLandmark = nullptr;
  };
  static const RoleString kRoleStrings[] = {
      {roles::MENUBAR, "a11y-android-role-menubar"_ns},
      {roles::SCROLLBAR, "a11y-android-role-scrollbar"_ns},
      {roles::ALERT, "a11y-android-role-alert"_ns},
      {roles::MENUPOPUP, "a11y-android-role-menupopup"_ns},
      {roles::DOCUMENT, "a11y-android-role-document"_ns},
      {roles::PANE, "a11y-android-role-pane"_ns},
      {roles::DIALOG, "a11y-android-role-dialog"_ns},
      {roles::SEPARATOR, "a11y-android-role-separator"_ns},
      {roles::TOOLBAR, "a11y-android-role-toolbar"_ns},
      {roles::STATUSBAR, "a11y-android-role-statusbar"_ns},
      {roles::COLUMNHEADER, "a11y-android-role-columnheader"_ns},
      {roles::ROWHEADER, "a11y-android-role-rowheader"_ns},
      {roles::LINK, "a11y-android-role-link"_ns},
      {roles::OUTLINE, "a11y-android-role-outline"_ns},
      {roles::OUTLINEITEM, "a11y-android-role-outlineitem"_ns},
      {roles::PAGETAB, "a11y-android-role-pagetab"_ns},
      {roles::PROPERTYPAGE, "a11y-android-role-propertypage"_ns},
      {roles::COMBOBOX, "a11y-android-role-combobox"_ns},
      {roles::SPINBUTTON, "a11y-android-role-spinbutton"_ns},
      {roles::DIAGRAM, "a11y-android-role-diagram"_ns},
      {roles::ANIMATION, "a11y-android-role-animation"_ns},
      {roles::BUTTONMENU, "a11y-android-role-buttonmenu"_ns},
      {roles::WHITESPACE, "a11y-android-role-whitespace"_ns},
      {roles::PAGETABLIST, "a11y-android-role-pagetablist"_ns},
      {roles::CANVAS, "a11y-android-role-canvas"_ns},
      {roles::CHECK_MENU_ITEM, "a11y-android-role-checkmenuitem"_ns},
      {roles::RADIO_MENU_ITEM, "a11y-android-role-radiomenuitem"_ns},
      {roles::TEXT_CONTAINER, "a11y-android-role-textcontainer"_ns},
      {roles::TOGGLE_BUTTON, "a11y-android-role-togglebutton"_ns},
      {roles::TREE_TABLE, "a11y-android-role-treetable"_ns},
      {roles::CAPTION, "a11y-android-role-caption"_ns},
      {roles::HEADING, "a11y-android-role-heading"_ns},
      {roles::COMBOBOX_LIST, "a11y-android-role-comboboxlist"_ns},
      {roles::COMBOBOX_OPTION, "a11y-android-role-comboboxoption"_ns},
      {roles::IMAGE_MAP, "a11y-android-role-imagemap"_ns},
      {roles::OPTION, "a11y-android-role-listboxoption"_ns},
      {roles::LISTBOX, "a11y-android-role-listbox"_ns},
      {roles::FLAT_EQUATION, "a11y-android-role-flatequation"_ns},
      {roles::NOTE, "a11y-android-role-note"_ns},
      {roles::FIGURE, "a11y-android-role-figure"_ns},
      {roles::DEFINITION_LIST, "a11y-android-role-definitionlist"_ns},
      {roles::TERM, "a11y-android-role-term"_ns},
      {roles::DEFINITION, "a11y-android-role-definition"_ns},
      {roles::SUMMARY, "a11y-android-role-summary"_ns},
      {roles::MATHML_TABLE, "a11y-android-role-mathmltable"_ns},
      {roles::MATHML_CELL, "a11y-android-role-mathmlcell"_ns},
      {roles::MATHML_ENCLOSED, "a11y-android-role-mathmlenclosed"_ns},
      {roles::MATHML_FRACTION, "a11y-android-role-mathmlfraction"_ns},
      {roles::MATHML_ROOT, "a11y-android-role-mathmlroot"_ns},
      {roles::MATHML_SQUARE_ROOT, "a11y-android-role-mathmlsquareroot"_ns},
      {roles::SUBSCRIPT, "a11y-android-role-subscript"_ns},
      {roles::SUPERSCRIPT, "a11y-android-role-superscript"_ns},
      {roles::NOTHING, "a11y-android-role-banner"_ns, nsGkAtoms::banner},
      {roles::NOTHING, "a11y-android-role-complementary"_ns,
       nsGkAtoms::complementary},
      {roles::NOTHING, "a11y-android-role-contentinfo"_ns,
       nsGkAtoms::contentinfo},
      {roles::NOTHING, "a11y-android-role-main"_ns, nsGkAtoms::main},
      {roles::NAVIGATION, "a11y-android-role-navigation"_ns,
       nsGkAtoms::navigation},
      {roles::NOTHING, "a11y-android-role-search"_ns, nsGkAtoms::search},
      {roles::REGION, "a11y-android-role-region"_ns, nsGkAtoms::region},
  };
  for (const RoleString& entry : kRoleStrings) {
    nsAutoString token;
    if (entry.mLandmark) {
      token.Assign(nsDependentAtomString(entry.mLandmark));
    } else {
      GetAccService()->GetStringRole(entry.mRole, token);
      token.StripWhitespace();
    }
    const nsString* localized = PreloadString(token, entry.mL10nId);
    if (!localized) {
      continue;
    }
    if (entry.mRole != roles::NOTHING) {
      sLocalizedRoles.InsertOrUpdate(entry.mRole, *localized);
    }
    if (entry.mLandmark) {
      sLocalizedLandmarks.InsertOrUpdate(entry.mLandmark, *localized);
    }
  }
}

void a11y::PlatformShutdown() {
  sLocalizedStrings.Clear();
  sLocalizedRoles.Clear();
  sLocalizedLandmarks.Clear();
}

void a11y::ProxyCreated(RemoteAccessible* aProxy) {
  SessionAccessibility::RegisterAccessible(aProxy);
}

void a11y::ProxyDestroyed(RemoteAccessible* aProxy) {
  SessionAccessibility::UnregisterAccessible(aProxy);
}

void a11y::PlatformEvent(Accessible* aTarget, uint32_t aEventType) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);
  if (!sessionAcc) {
    return;
  }

  switch (aEventType) {
    case nsIAccessibleEvent::EVENT_REORDER:
      sessionAcc->SendWindowContentChangedEvent();
      break;
    case nsIAccessibleEvent::EVENT_SCROLLING_START:
      if (Accessible* result = AccessibleWrap::DoPivot(
              aTarget, java::SessionAccessibility::HTML_GRANULARITY_DEFAULT,
              true, true)) {
        sessionAcc->SendAccessibilityFocusedEvent(result, false);
      }
      break;
    case nsIAccessibleEvent::EVENT_TEXT_VALUE_CHANGE:
    case nsIAccessibleEvent::EVENT_VALUE_CHANGE:
      if (aTarget->HasNumericValue()) {
        sessionAcc->SendValueChangedEvent(aTarget);
      }
      break;
    case nsIAccessibleEvent::EVENT_NAME_CHANGE:
      sessionAcc->MaybeSendLiveRegionEvents(aTarget);
      break;
    default:
      break;
  }
}

void a11y::PlatformStateChangeEvent(Accessible* aTarget, uint64_t aState,
                                    bool aEnabled) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);

  if (!sessionAcc) {
    return;
  }

  if (aState & states::CHECKED) {
    sessionAcc->SendClickedEvent(
        aTarget, java::SessionAccessibility::FLAG_CHECKABLE |
                     (aEnabled ? java::SessionAccessibility::FLAG_CHECKED : 0));
  }

  if (aState & states::EXPANDED) {
    sessionAcc->SendClickedEvent(
        aTarget,
        java::SessionAccessibility::FLAG_EXPANDABLE |
            (aEnabled ? java::SessionAccessibility::FLAG_EXPANDED : 0));
  }

  if (aState & states::SELECTED) {
    sessionAcc->SendSelectedEvent(aTarget, aEnabled);
  }

  if (aState & states::BUSY) {
    sessionAcc->SendWindowStateChangedEvent(aTarget);
  }
}

void a11y::PlatformFocusEvent(Accessible* aTarget) {
  if (RefPtr<SessionAccessibility> sessionAcc =
          SessionAccessibility::GetInstanceFor(aTarget)) {
    sessionAcc->SendFocusEvent(aTarget);
  }
}

void a11y::PlatformCaretMoveEvent(Accessible* aTarget, int32_t aOffset,
                                  bool aIsSelectionCollapsed,
                                  int32_t aGranularity, bool aFromUser) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);
  if (!sessionAcc) {
    return;
  }

  if (!aTarget->IsDoc() && !aFromUser && !aIsSelectionCollapsed) {
    // Pivot to the caret's position if it has an expanded selection.
    // This is used mostly for find in page.
    Accessible* leaf = TextLeafPoint::GetCaret(aTarget).mAcc;
    if (leaf) {
      if (Accessible* result = AccessibleWrap::DoPivot(
              leaf, java::SessionAccessibility::HTML_GRANULARITY_DEFAULT, true,
              true)) {
        sessionAcc->SendAccessibilityFocusedEvent(result, false);
      }
    }
  }

  sessionAcc->SendTextSelectionChangedEvent(aTarget, aOffset);
}

void a11y::PlatformTextChangeEvent(Accessible* aTarget, const nsAString& aStr,
                                   int32_t aStart, uint32_t aLen,
                                   bool aIsInsert, bool aFromUser) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);

  if (sessionAcc) {
    sessionAcc->SendTextChangedEvent(aTarget, aStr, aStart, aLen, aIsInsert,
                                     aFromUser);
  }
}

void a11y::PlatformShowHideEvent(Accessible* aTarget, Accessible* aParent,
                                 bool aInsert, bool aFromUser) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);

  if (sessionAcc) {
    if (aInsert && !aFromUser && !aTarget->IsTextLeaf()) {
      // If this was a non-user show event, it may be inside of a live region.
      // If this is a text leaf, we will handle that case in the text change
      // event of its parent.
      sessionAcc->MaybeSendLiveRegionEvents(aTarget);
    }
  }
}

void a11y::PlatformSelectionEvent(Accessible*, Accessible*, uint32_t) {}

void a11y::PlatformScrollingEvent(Accessible* aTarget, uint32_t aEventType,
                                  uint32_t aScrollX, uint32_t aScrollY,
                                  uint32_t aMaxScrollX, uint32_t aMaxScrollY) {
  if (aEventType == nsIAccessibleEvent::EVENT_SCROLLING) {
    RefPtr<SessionAccessibility> sessionAcc =
        SessionAccessibility::GetInstanceFor(aTarget);

    if (sessionAcc) {
      sessionAcc->SendScrollingEvent(aTarget, aScrollX, aScrollY, aMaxScrollX,
                                     aMaxScrollY);
    }
  }
}

void a11y::PlatformAnnouncementEvent(Accessible* aTarget,
                                     const nsAString& aAnnouncement,
                                     uint16_t aPriority) {
  RefPtr<SessionAccessibility> sessionAcc =
      SessionAccessibility::GetInstanceFor(aTarget);

  if (sessionAcc) {
    sessionAcc->SendAnnouncementEvent(aTarget, aAnnouncement, aPriority);
  }
}

template <typename Map, typename Key>
static bool CopyLocalizedString(const Map& aStrings, const Key& aKey,
                                nsAString& aLocalized) {
  MOZ_ASSERT(XRE_IsParentProcess());

  auto str = aStrings.Lookup(aKey);
  if (str) {
    aLocalized.Assign(*str);
  }

  return !!str;
}

bool a11y::LocalizeString(const nsAString& aToken, nsAString& aLocalized) {
  return CopyLocalizedString(sLocalizedStrings, aToken, aLocalized);
}

void a11y::LocalizeRole(role aRole, nsAString& aLocalized) {
  CopyLocalizedString(sLocalizedRoles, aRole, aLocalized);
}

bool a11y::LocalizeLandmark(nsStaticAtom* aLandmark, nsAString& aLocalized) {
  return CopyLocalizedString(sLocalizedLandmarks, aLandmark, aLocalized);
}

uint64_t a11y::GetCacheDomainsForKnownClients(uint64_t aCacheDomains) {
  (void)aCacheDomains;
  // XXX: Respond to clients such as TalkBack. For now, be safe and default to
  // caching all domains.
  return CacheDomain::All;
}

void a11y::GetHumanReadableInstantiatorStr(nsAString& aResult) {
  aResult.Truncate();
}
