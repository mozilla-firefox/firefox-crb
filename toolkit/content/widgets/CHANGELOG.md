<!-- last-update-commit: 2df59a304f13a2678d33d895f0ee26c8d9ae68d2 -->
# Changelog: Widgets

## Changes

### Migrate passwordmgr.properties to Fluent

This also removes two users of brand.properties, and unused bundle code in
LoginManagerAuthPrompter.

- Bug: [2103198](https://bugzilla.mozilla.org/show_bug.cgi?id=2103198)
- Revision: [D350534](https://phabricator.services.mozilla.com/D350534)
- Committed on: 2026-12-17

### revert change allowing for custom icons in moz-message-bar

- Bug: [2106588](https://bugzilla.mozilla.org/show_bug.cgi?id=2106588)
- Revision: [D353320](https://phabricator.services.mozilla.com/D353320)
- Committed on: 2026-12-16

### Remove the Nova pref check from the infobar styles

- Bug: [2098366](https://bugzilla.mozilla.org/show_bug.cgi?id=2098366)
- Revision: [D351353](https://phabricator.services.mozilla.com/D351353)
- Committed on: 2026-12-16

### Part 3: Add Fluent strings for the Accessibility panel, the accessibility highlighter and the color picker

The strings are migrated from the client and shared accessibility.properties,
except unused ones (accessibility.enable, accessibility.enabling,
accessibility.disable, accessibility.disabling,
accessibility.disable.disabledTitle, accessibility.disable.enabledTitle,
accessibility.enable.enabledTitle, accessibility.description.general.p2,
accessibility.contrast.ratio).

Highlighter strings go to the existing highlighters.ftl. The color picker
strings go to a new colorpicker.ftl, together with the colorPickerTooltip
strings from inspector.properties they were concatenated with. The existing
color picker strings move there from inspector.ftl, since they are also used
by the toolkit color picker.

accessibility-simulation-none is not migrated: accessibility.filter.none was
shared between the filters and the simulation menus.

- Bug: [2103384](https://bugzilla.mozilla.org/show_bug.cgi?id=2103384)
- Revision: [D351039](https://phabricator.services.mozilla.com/D351039)
- Committed on: 2026-12-16

### Make <panel-list> wait for popupshown

In preparation to fire popuppositioned on all panels, not only
<panel type=arrow>.

This was an issue already if we had a <panel type=arrow> wrapping a
panel-list (but I guess that's not super-common).

- Bug: [2103466](https://bugzilla.mozilla.org/show_bug.cgi?id=2103466)
- Revision: [D351114](https://phabricator.services.mozilla.com/D351114)
- Committed on: 2026-12-15

### Part 2: Add updated files to chrome-pixel-spacing override and remove needless stylelint-disables

- Bug: [2088614](https://bugzilla.mozilla.org/show_bug.cgi?id=2088614)
- Revision: [D344186](https://phabricator.services.mozilla.com/D344186)
- Committed on: 2026-12-12

### Remove the [hidden] guards that the base sheets already cover, and say why the others are needed

about:logins' `:host([hidden])` was the last rule in its `common.css`, so the file goes too. Each about:logins component sits in a tree that loads the in-content base sheet, and that sheet's `[hidden]` rule hides the host from outside. With the guard removed from every shadow root, a probe read `display: none` for all eight components with `hidden` set; `login-list` read `flex` only once the base rule was removed as well.

- Bug: [2097801](https://bugzilla.mozilla.org/show_bug.cgi?id=2097801)
- Revision: [D348522](https://phabricator.services.mozilla.com/D348522)
- Committed on: 2026-12-11

### Allow moz-message-bar to use a custom icon

- Bug: [2102494](https://bugzilla.mozilla.org/show_bug.cgi?id=2102494)
- Revision: [D349916](https://phabricator.services.mozilla.com/D349916)
- Committed on: 2026-12-11

### Type the browser element's `_sharingState` and rename it to `sharingState`

- Bug: [2104393](https://bugzilla.mozilla.org/show_bug.cgi?id=2104393)
- Revision: [D351623](https://phabricator.services.mozilla.com/D351623)
- Committed on: 2026-12-11

### Update Nova infobar styling for custom themes

Expose lwt-has-toolbar-color when a lightweight theme defines a toolbar color,
and apply floating infobar chrome (background, margins, radius) for themes
without a toolbar color and for vertical tabs with one.

- Bug: [2075638](https://bugzilla.mozilla.org/show_bug.cgi?id=2075638)
- Revision: [D337250](https://phabricator.services.mozilla.com/D337250)
- Committed on: 2026-12-10

### Properly handle datetime-local fields with mixed directionality

Some locales such as ar-EG include RTL marks in the date separators but not the time separators. In a datetime-local input, both date and time are present, so the direction changes between the date and time components. However, the fields become jumbled when the direction is changes.

Previously, a fix was attempted in D305915, but that patch achieved its result by forcing directionality, which regressed other RTL locales such as he-IL.

This patch reverts D305915 and addresses the core issue by grouping date elements separately from time elements, so they cannot be jumbled. Field advance and pickers have also been updated to match.

- Bug: [2082290](https://bugzilla.mozilla.org/show_bug.cgi?id=2082290)
- Revision: [D334409](https://phabricator.services.mozilla.com/D334409)
- Committed on: 2026-12-10

### Point the Firefox source docs links to source.firefox.dev/docs/

The docs move from firefox-source-docs.mozilla.org to
https://source.firefox.dev/docs/, with the same paths under /docs/.

Vendored code (third_party/, security/nss/, testing/web-platform/tests/) is
left to its upstream. The link in the localized ScrollLinkedEffectFound3
string isn't changed either, as that needs a new string ID.

- Bug: [2096593](https://bugzilla.mozilla.org/show_bug.cgi?id=2096593)
- Revision: [D346206](https://phabricator.services.mozilla.com/D346206)
- Committed on: 2026-12-09

### Keep moz-select's value when its options and value change together

Lit applies the native select's value before it re-renders the options, so the value landed on a node that was then reused for a different option, and update() adopted that option as the new value. Write the value back after rendering whenever it still matches an option.

- Bug: [2099850](https://bugzilla.mozilla.org/show_bug.cgi?id=2099850)
- Revision: [D349980](https://phabricator.services.mozilla.com/D349980)
- Committed on: 2026-12-09

### Skip popup setup that native macOS menubar menus don't use

macOS shows the menus of a menubar natively, built from the light DOM children of their popups, and ignores accesskeys. Assigning accesskeys flushed style in every popup that Spotlight opened without showing it, which took about half of the popupshowing time with many bookmark folders. The gutter check and the accesskey check in automation are skipped as well.

- Bug: [2097471](https://bugzilla.mozilla.org/show_bug.cgi?id=2097471)
- Revision: [D348070](https://phabricator.services.mozilla.com/D348070)
- Committed on: 2026-12-08

### Use literal Fluent IDs in several small consumers

Covers Reader View custom colors, credit card network names, password
autocomplete, about:sync-log and about:compat. Each needs only a few
lines, so they are grouped in one patch instead of one per component.

- Bug: [2098845](https://bugzilla.mozilla.org/show_bug.cgi?id=2098845)
- Revision: [D347254](https://phabricator.services.mozilla.com/D347254)
- Committed on: 2026-12-08

### Skip the accesskey check on the menus of the menubar macOS builds natively

The menubar's menus are built by Cocoa without popup frames, so they don't
report isNativeMenu. On macOS, treat the menus of the menubar that
AppWindow's LoadNativeMenus picks in a top-level window as native, also in
headless mode where the native menubar isn't built.

- Bug: [2098333](https://bugzilla.mozilla.org/show_bug.cgi?id=2098333)
- Revision: [D347163](https://phabricator.services.mozilla.com/D347163)
- Committed on: 2026-12-08

### Remove the --promo-border-color-vibrant token to fix the vibrant moz-promo border

--promo-border-color-vibrant resolves to --promo-border-color,
which the vibrant rule sets back to --promo-border-color-vibrant. The cycle
invalidates both, so the vibrant promo lost its border outside high contrast.
Both tokens have the same value under Nova, so we can remove the vibrant one.

- Bug: [2083580](https://bugzilla.mozilla.org/show_bug.cgi?id=2083580)
- Revision: [D348823](https://phabricator.services.mozilla.com/D348823)
- Committed on: 2026-12-08

### Show a "Labs" badge on the custom widgets group in AI controls

The custom widgets group in AI controls now shows a "LABS" badge next
to its heading, in the same style as the "BETA" badge on Smart Window.

`moz-fieldset` now has a `badge` slot, so a fieldset can show a badge
with a custom label.

- Bug: [2101302](https://bugzilla.mozilla.org/show_bug.cgi?id=2101302)
- Revision: [D348866](https://phabricator.services.mozilla.com/D348866)
- Committed on: 2026-12-07

### Add Figma Code Connect for moz-segmented-control

Map the Nova Segmented control and Segment components onto moz-segmented-control and moz-segmented-control-item using the Template API.

- Bug: [2085950](https://bugzilla.mozilla.org/show_bug.cgi?id=2085950)
- Revision: [D342738](https://phabricator.services.mozilla.com/D342738)
- Committed on: 2026-12-07

### Animate toolbar button hover and press with motion tokens

Fade the hover background and shrink the icon on press. Only the image
inside a toolbar button's icon box scales, so the background, radius and
focus ring stay put and nothing reflows. moz-button's toolbar variant,
which the sidebar launcher uses, gets the same motion.

- Bug: [2084655](https://bugzilla.mozilla.org/show_bug.cgi?id=2084655)
- Revision: [D344792](https://phabricator.services.mozilla.com/D344792)
- Committed on: 2026-12-07

### Use literal Fluent IDs in the theme picker

- Bug: [2098845](https://bugzilla.mozilla.org/show_bug.cgi?id=2098845)
- Revision: [D347253](https://phabricator.services.mozilla.com/D347253)
- Committed on: 2026-12-04

### Migrate wizard.properties to Fluent

- Bug: [2098632](https://bugzilla.mozilla.org/show_bug.cgi?id=2098632)
- Revision: [D346948](https://phabricator.services.mozilla.com/D346948)
- Committed on: 2026-12-04

### Use the deemphasized text color for moz-input-text placeholders

The user agent placeholder color measured 3.98:1 on white in the New Tab Clocks widget in light mode, below the 4.5:1 minimum. --text-color-deemphasized brings it to 6.67:1, and moz-input-search picks it up through its import of this sheet. Under forced colors and prefers-contrast the token is currentColor, so placeholders there now match the input text, like other deemphasized text.
| Dark Before | Dark After |
|---|---|
| {F86859499} | {F86859552} |
| Light Before | Light After |
|---|---|
| {F86859645} | {F86859629} |
| High Contrast Before | High Contrast After |
|---|---|
| {F86859711} | {F86859704} |

- Bug: [2099459](https://bugzilla.mozilla.org/show_bug.cgi?id=2099459)
- Revision: [D347607](https://phabricator.services.mozilla.com/D347607)
- Committed on: 2026-12-02

### Add a forced-colors value for the moz-promo type vibrant text color token

In HCM vibrant moz-promo message text had poor contrast because
--promo-message-text-color-vibrant had no forced-colors value.
This adds CanvasText as the forced-colors value, so the text stays paired with the vibrant background.

This also removes the temporary forced-colors override from the sidebar
pinned tabs promo, which was added as a stopgap for this bug.

- Bug: [2084375](https://bugzilla.mozilla.org/show_bug.cgi?id=2084375)
- Revision: [D337743](https://phabricator.services.mozilla.com/D337743)
- Committed on: 2026-12-02

### Wrap the toolbarbutton icon image in an icon box

This lets the image be scaled on its own while the box keeps the
background, radius and focus ring.

- Bug: [2084655](https://bugzilla.mozilla.org/show_bug.cgi?id=2084655)
- Revision: [D346741](https://phabricator.services.mozilla.com/D346741)
- Committed on: 2026-12-02

### Guard the token overrides that hide the tokens' high-contrast values

The sweep is value-neutral outside forced colors and prefers-contrast. Under those, the newly guarded overrides give way to the tokens' own high-contrast values.

The seven overrides it leaves unguarded keep their values on purpose; the next commit, which enables the stylelint rule, marks them with a disable comment and the reason.

- Bug: [2090679](https://bugzilla.mozilla.org/show_bug.cgi?id=2090679)
- Revision: [D341321](https://phabricator.services.mozilla.com/D341321)
- Committed on: 2026-12-02

### Declare the browser properties that other modules set on MozBrowser, and make awaitingSetURI public

The rename of `_awaitingSetURI` initializes it to false and resets it to false instead of deleting it; its only reader, the popup notification suppression check in browser.js, tests it for truthiness.

- Bug: [2098549](https://bugzilla.mozilla.org/show_bug.cgi?id=2098549)
- Revision: [D346935](https://phabricator.services.mozilla.com/D346935)
- Committed on: 2026-12-02

### Use moz-button type="toolbar" for the sidebar launcher buttons

The toolbar variant mirrors .toolbarbutton-1, so the launcher picks up toolbar
button styling from moz-button. It swaps the selected state's colors under
forced colors, so the icon now follows the text there instead of the toolbar
icon fill. The variant's icon size moves to the host so that the launcher
can keep its own size.

- Bug: [2097817](https://bugzilla.mozilla.org/show_bug.cgi?id=2097817)
- Revision: [D346286](https://phabricator.services.mozilla.com/D346286)
- Committed on: 2026-12-01

### Add ShortcutUtils.hasShortcut() for keys whose shortcut was cleared

It replaces the "key"/"keycode" checks in about:keyboard and the app menu, and keeps menu items from logging a warning for such a key.

- Bug: [2093948](https://bugzilla.mozilla.org/show_bug.cgi?id=2093948)
- Revision: [D343680](https://phabricator.services.mozilla.com/D343680)
- Committed on: 2026-12-01

### Don't let Fluent translate the moz-badge label span that holds the custom label

Translating the span replaced Lit's part markers, so setting a label afterwards threw.

- Bug: [2093157](https://bugzilla.mozilla.org/show_bug.cgi?id=2093157)
- Revision: [D343006](https://phabricator.services.mozilla.com/D343006)
- Committed on: 2026-11-28

### Keep a moz-page-nav button in the tab order when no view is selected

With allowNoSelection every nav button had tabindex=-1, so the navigation
was unreachable by keyboard. Keep the first visible button tabbable then,
and start arrow-key navigation from it.

Also re-enable browser_experimental_features_filter.js on Linux. It was skipped
for bug 1969933, which has not recurred elsewhere since bug 2040000 (a plausible
fix); its failure on the a11y-checks config is the bug fixed here.

- Bug: [2096677](https://bugzilla.mozilla.org/show_bug.cgi?id=2096677)
- Revision: [D345473](https://phabricator.services.mozilla.com/D345473)
- Committed on: 2026-11-26

### Don't load the address bar value override when restoring a session unless a load of that value was in progress

- Bug: [2092178](https://bugzilla.mozilla.org/show_bug.cgi?id=2092178)
- Revision: [D342451](https://phabricator.services.mozilla.com/D342451)
- Committed on: 2026-11-26

### Migrate autocomplete.properties to Fluent

Move bookmarkKeywordSearch to browser.ftl and have `UrlbarProviderBookmarkKeywords`
set `payload.titleL10n` instead of a localized `payload.title`, so the view
follows the behavior of other results. The typed text is highlighted
through `argsHighlights`.

- Bug: [1667795](https://bugzilla.mozilla.org/show_bug.cgi?id=1667795)
- Revision: [D345620](https://phabricator.services.mozilla.com/D345620)
- Committed on: 2026-11-26

### Pivot the panel open animation on the corner it hangs from

The animation assumed every panel hangs from its top inline-end corner, so only
one opening down and towards the inline-start, like the app menu, scaled out of
the right place. The popuppositioned handlers already resolve the post-flip
alignment to set `side`, so they now also reflect the physical corner nearest
the anchor as `alignmentcorner`, and popup.css pivots on that. The handler was
duplicated between panel and the places arrow popup, so it now lives in a
shared MozAnchoredPopupMixin.

Resolving the corner there rather than in CSS keeps it consistent with `side`,
which reads the same computed direction. The old `:dir(rtl)` rule followed the
`dir` attribute instead, so it missed XUL-root windows, which carry `localedir`.

Two visible side effects. A panel beside its anchor and aligned on its bottom
edge, `start_after` or `end_after`, now rises from a bottom corner instead of
dropping in, which `side` alone could not express. An unanchored arrow panel in
LTR now pivots on its top left rather than its top right.

- Bug: [2089403](https://bugzilla.mozilla.org/show_bug.cgi?id=2089403)
- Revision: [D343218](https://phabricator.services.mozilla.com/D343218)
- Committed on: 2026-11-26

### Record on the browser whether the user typed the address bar value override (no functional change)

Bug 1645648 uses it.

- Bug: [2092179](https://bugzilla.mozilla.org/show_bug.cgi?id=2092179)
- Revision: [D342450](https://phabricator.services.mozilla.com/D342450)
- Committed on: 2026-11-25

### Keep the address bar value override and its loading state in one object on the browser (no functional change)

The urlbarOverride getter reports loadStarted through loadStartedSinceUrlbarOverride, which skips it while isNavigating as didStartLoadSinceLastUserTyping() did, so the remoteness-change paths restore the same state as before.

- Bug: [2092179](https://bugzilla.mozilla.org/show_bug.cgi?id=2092179)
- Revision: [D342448](https://phabricator.services.mozilla.com/D342448)
- Committed on: 2026-11-25

### Rename userTypedValue to urlbarOverrideValue, and to overrideValue on the address bar (no functional change)

Session data keeps the userTypedValue and userTypedClear keys; a later patch in this bug renames them.

- Bug: [2092179](https://bugzilla.mozilla.org/show_bug.cgi?id=2092179)
- Revision: [D342447](https://phabricator.services.mozilla.com/D342447)
- Committed on: 2026-11-25

### Leave the host element's overflow alone when the panel-list is a popover

- Bug: [2093275](https://bugzilla.mozilla.org/show_bug.cgi?id=2093275)
- Revision: [D343490](https://phabricator.services.mozilla.com/D343490)
- Committed on: 2026-11-24

### Hide internal fields from the Storybook args table

- Bug: [2086740](https://bugzilla.mozilla.org/show_bug.cgi?id=2086740)
- Revision: [D338344](https://phabricator.services.mozilla.com/D338344)
- Committed on: 2026-11-23

### Declare reusable component properties in the constructor

- Bug: [2086731](https://bugzilla.mozilla.org/show_bug.cgi?id=2086731)
- Revision: [D338331](https://phabricator.services.mozilla.com/D338331)
- Committed on: 2026-11-23

### Let a panel-list keep the letters typed while its submenu is still aligning before it shows

The outer list stood aside as soon as the submenu was open, but the submenu only listens for keys once its asynchronous alignment is done, so a letter typed right after hovering a submenu host was dropped by both lists.

- Bug: [2092570](https://bugzilla.mozilla.org/show_bug.cgi?id=2092570)
- Revision: [D342614](https://phabricator.services.mozilla.com/D342614)
- Committed on: 2026-11-20

### Migrate <dialog> and nsIPrompt button labels to Fluent

Default <dialog> buttons now use Fluent IDs, so their labels update when the
app language changes while a dialog is open.

button-help and accesskey-help are not migrated: they have been unused since
bug 1784882 removed the <dialog> Help button. unknownCancel.label is dropped
because the download dialog now uses the default Cancel label.

- Bug: [2087965](https://bugzilla.mozilla.org/show_bug.cgi?id=2087965)
- Revision: [D338716](https://phabricator.services.mozilla.com/D338716)
- Committed on: 2026-11-19

### Have `./mach buildtokens` regenerate the use-design-tokens checked-properties docs page

- Bug: [2093095](https://bugzilla.mozilla.org/show_bug.cgi?id=2093095)
- Revision: [D342961](https://phabricator.services.mozilla.com/D342961)
- Committed on: 2026-11-17

### Fix infobar icon alignment

- Bug: [2079920](https://bugzilla.mozilla.org/show_bug.cgi?id=2079920)
- Revision: [D342599](https://phabricator.services.mozilla.com/D342599)
- Committed on: 2026-11-17

### Remove the bug 1495350 fill-mode workaround from the video controls fade animations

- Bug: [2087917](https://bugzilla.mozilla.org/show_bug.cgi?id=2087917)
- Revision: [D338629](https://phabricator.services.mozilla.com/D338629)
- Committed on: 2026-11-16

### Migrate Safe Browsing, captive portal and keyword fixup notification bar strings from browser.properties to Fluent

- Bug: [2090208](https://bugzilla.mozilla.org/show_bug.cgi?id=2090208)
- Revision: [D340435](https://phabricator.services.mozilla.com/D340435)
- Committed on: 2026-11-16

### Use moz-src for toolkit/components/contentanalysis

- Bug: [2092017](https://bugzilla.mozilla.org/show_bug.cgi?id=2092017)
- Revision: [D342072](https://phabricator.services.mozilla.com/D342072)
- Committed on: 2026-11-15

### Reset the autocomplete popup's mousedOverIndex when it hides

Only the mousemove/mouseout handlers and onSearchBegin reset it, and form fill
never calls onSearchBegin, so a reopened popup still reported the row hovered
the last time it was open. This broke browser_popup_mouseover.js when run twice
in the same browser, the reason for its verify-standalone annotation (bug 1995208).

- Bug: [2092327](https://bugzilla.mozilla.org/show_bug.cgi?id=2092327)
- Revision: [D342378](https://phabricator.services.mozilla.com/D342378)
- Committed on: 2026-11-14

### Match moz-box-group item corner radii to the group's outline

Bug 1998446 switched moz-box-group from a border to an outline but kept
--box-border-radius-inner on the first and last items. Since an outline
doesn't inset the content, the items' 11px corners got clipped by the
group's 12px overflow clip, making focus rings look thinner on the curves.

- Bug: [2060699](https://bugzilla.mozilla.org/show_bug.cgi?id=2060699)
- Revision: [D338148](https://phabricator.services.mozilla.com/D338148)
- Committed on: 2026-11-13

### Replace button.footer with moz-button in toolkit/content/widgets/

- Bug: [2005078](https://bugzilla.mozilla.org/show_bug.cgi?id=2005078)
- Revision: [D328711](https://phabricator.services.mozilla.com/D328711)
- Committed on: 2026-11-11

### Part 3 - Ignore key presses on disabled focused controls

Controls that keeps focus after becoming disabled still handle key presses.

This change makes nsGenericHTMLElement::HandleKeyboardActivation and
HTMLInputElement::PostHandleEvent clear pending keyboard activation and skip
default key handling while the control is disabled.

- Bug: [2087206](https://bugzilla.mozilla.org/show_bug.cgi?id=2087206)
- Revision: [D338542](https://phabricator.services.mozilla.com/D338542)
- Committed on: 2026-11-11

### Check that the items an intended-duplicate-accesskey lists share its accesskey

The check also rejects an empty value, so it skips WebExtension items by their class, since they can't name the items they collide with, and ext-menus.js stops setting the attribute on them. Thunderbird's ext-menus.js still sets it empty on items with the same class, which stays accepted.

- Bug: [2084130](https://bugzilla.mozilla.org/show_bug.cgi?id=2084130)
- Revision: [D335598](https://phabricator.services.mozilla.com/D335598)
- Committed on: 2026-11-11

### Number the accesskeys of spelling suggestions and dictionaries

Extension items with no typeable letter share that numbering, so past nine they now get 0 and then wrap around and cycle where they used to go without an accesskey.

- Bug: [2091323](https://bugzilla.mozilla.org/show_bug.cgi?id=2091323)
- Revision: [D336135](https://phabricator.services.mozilla.com/D336135)
- Committed on: 2026-11-10

### Dispatch an autocomplete secondary action for its own row, not the selected one

`selectAutoCompleteEntry()` looked up the entry from
`openedPopup.selectedIndex`, and only `mousemove` selects a row. After a
delete, `FormHistoryChild` repopulates the popup, and `ClearResults()`
sets the selection to -1. The next row moves up under the pointer. Its
trash button shows on `:hover`, and its `mousedown` handler stops the
event before the richlistitem can select the row. Clicking it did
nothing until the mouse moved again.

Each row's `activateAction` closure now captures the row index and
passes it to `selectAutoCompleteEntry(secondary, actionIndex, index)`.
`index` defaults to `openedPopup.selectedIndex`, so the primary
`AutoComplete:SelectEntry` path is unchanged.

- Bug: [2088433](https://bugzilla.mozilla.org/show_bug.cgi?id=2088433)
- Revision: [D340063](https://phabricator.services.mozilla.com/D340063)
- Committed on: 2026-11-10

### Remove the unused icon space from the urlbar result menu items

- Bug: [2088759](https://bugzilla.mozilla.org/show_bug.cgi?id=2088759)
- Revision: [D339432](https://phabricator.services.mozilla.com/D339432)
- Committed on: 2026-11-10

### Merge nsDocShellTreeOwner into nsWebBrowser

Now that nsWebBrowser no longer has its own nsIBaseWindow implementation,
there's no reason for the tree owner to be a separate object.

- Bug: [2090941](https://bugzilla.mozilla.org/show_bug.cgi?id=2090941)
- Revision: [D340902](https://phabricator.services.mozilla.com/D340902)
- Committed on: 2026-11-10

### Mark all reusable components as stable in Storybook

- Bug: [2086736](https://bugzilla.mozilla.org/show_bug.cgi?id=2086736)
- Revision: [D338322](https://phabricator.services.mozilla.com/D338322)
- Committed on: 2026-11-09

### Compute arrowscrollbox's scrolledtostart/scrolledtoend attributes once layout is flushed

The rAF callback that computes them reads getBoundsWithoutFlushing before the tick's layout flush, so the bounds can include a frame that hasn't been reflowed yet, such as a collapsed tab group's overflow counter. Its zero-width rect at the scrolled content's origin looks like it is inside the scrollport, leaving scrolledtoend stuck. The fix only covers chrome windows, the only ones with promiseDocumentFlushed.

nsIDOMWindowUtils.needsFlush is no substitute for promiseDocumentFlushed: running throttled animations keep it true.

- Bug: [1928146](https://bugzilla.mozilla.org/show_bug.cgi?id=1928146)
- Revision: [D338037](https://phabricator.services.mozilla.com/D338037)
- Committed on: 2026-11-09

### Wrap secondName in PopupNotifications like name

- Bug: [2044364](https://bugzilla.mozilla.org/show_bug.cgi?id=2044364)
- Revision: [D337112](https://phabricator.services.mozilla.com/D337112)
- Committed on: 2026-11-09

### Build Lit

- Bug: [2084759](https://bugzilla.mozilla.org/show_bug.cgi?id=2084759)
- Revision: [D336537](https://phabricator.services.mozilla.com/D336537)
- Committed on: 2026-11-07

### Trim down contentaccessible files from toolkit/content

Make toolkit/content not content-accessible, and move the actual things
we need to CONTENT_ACCESSIBLE_FILES.

Note that icons loaded from UA sheets don't need this for example,
because those sheets load with the system principal.

We add the new IsTrustedUISource to allow loading chrome:// and resource://,
and include pdf.js and privileged extensions. pdf.js imports moz-message-bar
from chrome://global, about:compat is a privileged extension page that uses
in-content/common.css.

We make the PiP text tracks content-accessible because the PiP player document
has a null principal.

- Bug: [2088635](https://bugzilla.mozilla.org/show_bug.cgi?id=2088635)
- Revision: [D339312](https://phabricator.services.mozilla.com/D339312)
- Committed on: 2026-11-07

### Export design tokens for the web

- Bug: [2077247](https://bugzilla.mozilla.org/show_bug.cgi?id=2077247)
- Revision: [D338315](https://phabricator.services.mozilla.com/D338315)
- Committed on: 2026-11-07

### Cleanup all code related to the old "Privacy" pane in about:preferences

privacy.js used to import permissions-data.mjs and passwords-autofill.mjs on
page load. privacy.mjs depends on preferences and settings they register, so
it now imports them itself.

Since permissions-data.mjs now loads with its pane, notificationSettingsEntry
can render before its async getControlConfig() resolves. Its static l10nId is
now the message without a $count argument.

The FIPS alert in passwords-autofill.mjs read its strings from elements that
only existed in privacy.inc.xhtml; it now formats them through Fluent. The
privacy-pane-loaded handler in FormAutofillParent only served the legacy pane.

The legacy setting groups were removed, and their redesigned replacements lost the 2 suffix.

- Bug: [2049031](https://bugzilla.mozilla.org/show_bug.cgi?id=2049031)
- Revision: [D338502](https://phabricator.services.mozilla.com/D338502)
- Committed on: 2026-11-05

### Use content-accessible for allowed saved images from the context menu

As a prerequisite to make the desktop-jar not contentaccessible.

- Bug: [2088993](https://bugzilla.mozilla.org/show_bug.cgi?id=2088993)
- Revision: [D339581](https://phabricator.services.mozilla.com/D339581)
- Committed on: 2026-11-05

### Part 2: clean up existing usage of data-l10n-attrs='accesskey' on moz-button

- Bug: [1942186](https://bugzilla.mozilla.org/show_bug.cgi?id=1942186)
- Revision: [D321564](https://phabricator.services.mozilla.com/D321564)
- Committed on: 2026-11-04

### Add automatic Fluent support for moz-button accesskeys

- Bug: [1942186](https://bugzilla.mozilla.org/show_bug.cgi?id=1942186)
- Revision: [D321563](https://phabricator.services.mozilla.com/D321563)
- Committed on: 2026-11-04

### Migrate Code Connect templates to the Template API

Migrate in-tree `.figma.ts` files to the Template API, add `toolkit/figma.config.json`,
and document publish/create from the repository root. Register `figma.config.json` for
Bugzilla file metadata and use `import-x` in the figma ESLint config block.

- Bug: [2059041](https://bugzilla.mozilla.org/show_bug.cgi?id=2059041)
- Revision: [D317072](https://phabricator.services.mozilla.com/D317072)
- Committed on: 2026-11-04

### Avoid per-element style flushes and restyles when setting up media controls

Cache control widths by CSS property and touch mode so repeated setup does
not interleave document-wide computed-style flushes with DOM writes.

Cache parsed widget templates per document and markup identifier, including
the keyboard tab preference for full controls. Import a clone for each
instance instead of parsing the same markup for every media element.

Skip creating throwaway animations for immediate fades. Initialize audio
controls to layout's 300px fallback intrinsic width to avoid a redundant
restyle and reflow on the first resizevideocontrols event.

Add a mochitest checking restyle counts when setting up many media elements.

- Bug: [1943629](https://bugzilla.mozilla.org/show_bug.cgi?id=1943629)
- Revision: [D336838](https://phabricator.services.mozilla.com/D336838)
- Committed on: 2026-11-04

### Remove menu-trigger from the row whose result menu was hidden

- Bug: [2085684](https://bugzilla.mozilla.org/show_bug.cgi?id=2085684)
- Revision: [D336572](https://phabricator.services.mozilla.com/D336572)
- Committed on: 2026-11-04

### [Research Agent][FE] Add a reusable clarifying question card for Smart Window AI flows

- Bug: [2086741](https://bugzilla.mozilla.org/show_bug.cgi?id=2086741)
- Revision: [D337687](https://phabricator.services.mozilla.com/D337687)
- Committed on: 2026-11-04

### Part 2 - Retain focus in date/time inputs on disabling

A focused date or time input still loses focus when it becomes disabled. Focus
sits on an edit field inside the input's UA widget via `-moz-user-focus: none`.

- Bug: [2087206](https://bugzilla.mozilla.org/show_bug.cgi?id=2087206)
- Revision: [D338541](https://phabricator.services.mozilla.com/D338541)
- Committed on: 2026-11-03

### Add general popover support to moz-button

Refactor `MenuController` into `PopoverController` and make `MenuController` a
subclass. Add a `popoverTarget` property to `moz-button`.

- Bug: [2085227](https://bugzilla.mozilla.org/show_bug.cgi?id=2085227)
- Revision: [D336322](https://phabricator.services.mozilla.com/D336322)
- Committed on: 2026-10-30

### Switch from eslint-plugin-import to eslint-plugin-import-x (comment-only changes for ESLint)

- Bug: [2086287](https://bugzilla.mozilla.org/show_bug.cgi?id=2086287)
- Revision: [D337324](https://phabricator.services.mozilla.com/D337324)
- Committed on: 2026-10-30

### Drop "Learn More" text in insecure connection autocomplete dropdown warning

- Bug: [2060834](https://bugzilla.mozilla.org/show_bug.cgi?id=2060834)
- Revision: [D336237](https://phabricator.services.mozilla.com/D336237)
- Committed on: 2026-10-30

### Use overflow-wrap: anywhere for moz-box-item descriptions

word-break: break-all split ordinary words mid-word in every locale. overflow-wrap: anywhere still breaks long URLs when they would overflow.

- Bug: [2086282](https://bugzilla.mozilla.org/show_bug.cgi?id=2086282)
- Revision: [D337316](https://phabricator.services.mozilla.com/D337316)
- Committed on: 2026-10-29

### Use MozElementMixin's XUL template format in arrowscrollbox and menupopup

They defined an instance markup getter and their own fragment getter,
but this behaviour is already provided by MozElementMixin which they
inherit from.

- Bug: [2085569](https://bugzilla.mozilla.org/show_bug.cgi?id=2085569)
- Revision: [D336524](https://phabricator.services.mozilla.com/D336524)
- Committed on: 2026-10-27

### Don't hide panel-list on resize events bubbling up from in-process subframes

A page settling its size while a panel-list in a XUL panel was opening hid it before popupshown, timing out browser_policy_search_engine.js.

- Bug: [2077716](https://bugzilla.mozilla.org/show_bug.cgi?id=2077716)
- Revision: [D336674](https://phabricator.services.mozilla.com/D336674)
- Committed on: 2026-10-27

### Allow moz-promo to support custom image content via a new image slot

- Bug: [2033485](https://bugzilla.mozilla.org/show_bug.cgi?id=2033485)
- Revision: [D334749](https://phabricator.services.mozilla.com/D334749)
- Committed on: 2026-10-27

### Hide panel-list popovers that aren't in the top layer to prevent flickering

When the browser hides the popover itself (a light dismiss, or another auto
popover evicting it), panel-list only clears its open attribute when the queued
toggle event fires. Until then, the open attribute keeps the list displayed
outside the top layer, so it can paint a frame at its absolute position, e.g.
flickering to the side after a press-drag-release.

Tie the panel's display to :popover-open instead, so it disappears as soon as
it leaves the top layer. The [showing] exception keeps it laid out while
setAlign() measures it before showPopover() is called.

- Bug: [2076103](https://bugzilla.mozilla.org/show_bug.cgi?id=2076103)
- Revision: [D333485](https://phabricator.services.mozilla.com/D333485)
- Committed on: 2026-10-27

### Add Storybook documentation for the segmented control

Adds a README for moz-segmented-control that follows the shape of the other component docs.

- Bug: [2049719](https://bugzilla.mozilla.org/show_bug.cgi?id=2049719)
- Revision: [D332046](https://phabricator.services.mozilla.com/D332046)
- Committed on: 2026-10-26

### Register panel-list anchors as popover invokers in about:profiling

This menu opens on mousedown from a button that isn't the panel-list's popover
invoker, so the UA treats the release as outside the popover and light-dismisses
it. Since bug 2071887 panel-list follows that dismissal, closing the menu as
soon as the mouse button is released. Use moz-button's menuId in about:profiling
and document the invoker requirement in the panel-list README.

- Bug: [2080339](https://bugzilla.mozilla.org/show_bug.cgi?id=2080339)
- Revision: [D333486](https://phabricator.services.mozilla.com/D333486)
- Committed on: 2026-10-23

### Announce the new position after reordering a moz-box-group reorderable list

When options are wrapped in other elements, such as setting-control in
settings, moving an item up only fires subtree move events, so NVDA does
not announce the item's new position. The group now announces "Item moved
to position N of M" with ariaNotify().

- Bug: [2042935](https://bugzilla.mozilla.org/show_bug.cgi?id=2042935)
- Revision: [D332602](https://phabricator.services.mozilla.com/D332602)
- Committed on: 2026-10-23

### Don't capture a tab preview thumbnail of a browser without content to draw

When the content has no width or document height, the computed scale wasn't
finite and drawSnapshot threw. browser.drawSnapshot is also meant to return
false on failure, but it returned the promise without awaiting it, so its
catch never ran.

- Bug: [2083167](https://bugzilla.mozilla.org/show_bug.cgi?id=2083167)
- Revision: [D335272](https://phabricator.services.mozilla.com/D335272)
- Committed on: 2026-10-20

### Include panel-item's shortcut text in its accessible name

- Bug: [2079160](https://bugzilla.mozilla.org/show_bug.cgi?id=2079160)
- Revision: [D335711](https://phabricator.services.mozilla.com/D335711)
- Committed on: 2026-10-20

### Prevent Nova infobar warning icon border from clipping in forced-colors

Draw the Nova message bar icon divider with border-inline-end only, remove
the padding-offset token, and drop the infobar icon ring so forced-colors
does not clip the warning icon.

- Bug: [2066751](https://bugzilla.mozilla.org/show_bug.cgi?id=2066751)
- Revision: [D327844](https://phabricator.services.mozilla.com/D327844)
- Committed on: 2026-10-20

### Remove nsIDOMXULRelatedElement

Accessibility was the only consumer of this interface.
JS callers call getRelatedElement directly, so those methods remain.

- Bug: [2080675](https://bugzilla.mozilla.org/show_bug.cgi?id=2080675)
- Revision: [D333997](https://phabricator.services.mozilla.com/D333997)
- Committed on: 2026-10-20

### Have the XUL tabbox widget label tab panels with ariaLabelledByElements instead of computing the relation in accessibility code

XULTabAccessible and XULTabpanelAccessible computed LABEL_FOR and LABELLED_BY by calling the JS getRelatedElement methods, which can run arbitrary script from accessibility code.
For example, tabbrowser's getRelatedElement can insert a lazy browser in the middle of a restyle.
Instead, the tabbox widget now sets ariaLabelledByElements on each panel, which the generic relation code already handles.
XULTabpanelAccessible ignores the resulting name so that panels remain unnamed as before, since naming tabbrowser panels would cause redundant screen reader reporting.

- Bug: [2080675](https://bugzilla.mozilla.org/show_bug.cgi?id=2080675)
- Revision: [D333996](https://phabricator.services.mozilla.com/D333996)
- Committed on: 2026-10-20

### Part 2: Build Lit

- Bug: [2058614](https://bugzilla.mozilla.org/show_bug.cgi?id=2058614)
- Revision: [D333414](https://phabricator.services.mozilla.com/D333414)
- Committed on: 2026-10-19

### Declare the lastLocationChange property that the tabbrowser sets on browser elements

- Bug: [2081869](https://bugzilla.mozilla.org/show_bug.cgi?id=2081869)
- Revision: [D333884](https://phabricator.services.mozilla.com/D333884)
- Committed on: 2026-10-16

### Update infobar.css to pass use-design-tokens

- Bug: [2018318](https://bugzilla.mozilla.org/show_bug.cgi?id=2018318)
- Revision: [D330053](https://phabricator.services.mozilla.com/D330053)
- Committed on: 2026-10-16

### Show the existing picture-in-picture overlay on Android videos without controls

When a video is in picture-in-picture, the source video shows an overlay
saying where the video went. On desktop this works whether or not the
video has the controls attribute. On Android it only worked with
controls: switchImpl() checked isMobile before isPictureInPictureVideo,
so a video without controls always got NoControlsMobileImplWidget. That
widget only has markup for the click-to-play button, so the source video
kept playing in the page next to the picture-in-picture window.

This moves the isPictureInPictureVideo check above isMobile, so Android
reaches NoControlsPictureInPictureImplWidget and its existing overlay.
No new overlay is added, and desktop behavior is unchanged: the desktop
branch order is the same.

It also updates the overlay's icon and string on Android to match
Android's picture-in-picture design. The icon is switched with
-moz-platform: android in CSS. The string is set in both
VideoControlsImplWidget and NoControlsPictureInPictureImplWidget, so it
reads the same whether or not the video has controls.

GeckoView tests check that the source video shows the message with and
without controls, and that a video not in picture-in-picture shows none.

- Bug: [2080998](https://bugzilla.mozilla.org/show_bug.cgi?id=2080998)
- Revision: [D324173](https://phabricator.services.mozilla.com/D324173)
- Committed on: 2026-10-15

### Part 3: Disallow needless disabling of stylelint rules

Some of these files have failures for the `use-design-tokens` rule, but they are already included in the Stylelint rollouts, so the comments are redundant.

- Bug: [2028226](https://bugzilla.mozilla.org/show_bug.cgi?id=2028226)
- Revision: [D328216](https://phabricator.services.mozilla.com/D328216)
- Committed on: 2026-10-14

### Let typing a letter in an open menu select an item with a label that starts with punctuation or an emoji

- Bug: [2076174](https://bugzilla.mozilla.org/show_bug.cgi?id=2076174)
- Revision: [D331928](https://phabricator.services.mozilla.com/D331928)
- Committed on: 2026-10-14

### Add getMenuItems() to menupopup and panel-list, and assign auto accesskeys to the items it returns

This reaches auto-accesskey items in nested menugroups and type="menu" buttons, which the selector missed, and stops hidden items' accesskeys from counting as taken.

- Bug: [2076174](https://bugzilla.mozilla.org/show_bug.cgi?id=2076174)
- Revision: [D331927](https://phabricator.services.mozilla.com/D331927)
- Committed on: 2026-10-14

### Even out the panel-list padding and make its corners concentric with its items in Nova

- Bug: [2064788](https://bugzilla.mozilla.org/show_bug.cgi?id=2064788)
- Revision: [D322517](https://phabricator.services.mozilla.com/D322517)
- Committed on: 2026-10-13

### Expose sidebar bookmarks and history as an ARIA tree

- Bug: [2051183](https://bugzilla.mozilla.org/show_bug.cgi?id=2051183)
- Revision: [D331715](https://phabricator.services.mozilla.com/D331715)
- Committed on: 2026-10-13

### Add type info to UrlbarInput::browserWindow.gBrowser

- Bug: [2080260](https://bugzilla.mozilla.org/show_bug.cgi?id=2080260)
- Revision: [D332469](https://phabricator.services.mozilla.com/D332469)
- Committed on: 2026-10-13

### Count a disabled panel-item with an accesskey when deciding whether auto-accesskey items get accesskeys

Every panel-item has role="presentation", so the selector meant for informational menu items matched all disabled panel-items.

- Bug: [2076174](https://bugzilla.mozilla.org/show_bug.cgi?id=2076174)
- Revision: [D331926](https://phabricator.services.mozilla.com/D331926)
- Committed on: 2026-10-13

### Let typing a letter in an open panel-list select an item with a label that starts with punctuation or an emoji

An item with an empty accesskey attribute now counts as having no accesskey, as it already did in a menupopup.

- Bug: [2079597](https://bugzilla.mozilla.org/show_bug.cgi?id=2079597)
- Revision: [D331925](https://phabricator.services.mozilla.com/D331925)
- Committed on: 2026-10-13

### Forward aria-label to reorderable moz-box-group listboxes

`moz-box-group` renders reorderable lists as listboxes. Map the host's
`aria-label` to the inner list so the listbox, not its generic host,
receives the accessible name.

- Bug: [2056293](https://bugzilla.mozilla.org/show_bug.cgi?id=2056293)
- Revision: [D328296](https://phabricator.services.mozilla.com/D328296)
- Committed on: 2026-10-08

### Extend HTMLElementTagNameMap for UI Widgets

- Bug: [2078801](https://bugzilla.mozilla.org/show_bug.cgi?id=2078801)
- Revision: [D331341](https://phabricator.services.mozilla.com/D331341)
- Committed on: 2026-10-07

### Use named exports for UI Widgets component classes

- Bug: [1997653](https://bugzilla.mozilla.org/show_bug.cgi?id=1997653)
- Revision: [D331340](https://phabricator.services.mozilla.com/D331340)
- Committed on: 2026-10-07

### Move moz-box-item arrow key focus handling out of focus()

This keeps focus() compatible with HTMLElement.focus(options), which the
HTMLElementTagNameMap types require.

- Bug: [2078840](https://bugzilla.mozilla.org/show_bug.cgi?id=2078840)
- Revision: [D331339](https://phabricator.services.mozilla.com/D331339)
- Committed on: 2026-10-07

### Part 1: Use moz-card instead of custom cards

- Bug: [2031006](https://bugzilla.mozilla.org/show_bug.cgi?id=2031006)
- Revision: [D325064](https://phabricator.services.mozilla.com/D325064)
- Committed on: 2026-10-07

### Cycle through panel-list items that share an accesskey, skipping hidden and disabled ones

With focus outside every list, an open submenu now takes an accesskey as it already took a first letter, and its outer list stands aside. A key such as `"` that the old selector couldn't quote no longer throws.

- Bug: [2053735](https://bugzilla.mozilla.org/show_bug.cgi?id=2053735)
- Revision: [D330940](https://phabricator.services.mozilla.com/D330940)
- Committed on: 2026-10-07

### Reverse moz-page-nav Left and Right arrow keys in RTL

- Bug: [2067363](https://bugzilla.mozilla.org/show_bug.cgi?id=2067363)
- Revision: [D330052](https://phabricator.services.mozilla.com/D330052)
- Committed on: 2026-10-07

### Ignore modified arrow keys in moz-page-nav

- Bug: [2067363](https://bugzilla.mozilla.org/show_bug.cgi?id=2067363)
- Revision: [D330051](https://phabricator.services.mozilla.com/D330051)
- Committed on: 2026-10-07

### Ignore modified arrow keys in SelectControlBaseElement

- Bug: [2067363](https://bugzilla.mozilla.org/show_bug.cgi?id=2067363)
- Revision: [D330050](https://phabricator.services.mozilla.com/D330050)
- Committed on: 2026-10-07

### Rename input tokens to differentiate between shared and specialized tokens

- Bug: [2045965](https://bugzilla.mozilla.org/show_bug.cgi?id=2045965)
- Revision: [D327420](https://phabricator.services.mozilla.com/D327420)
- Committed on: 2026-10-06

### Support a keyboard shortcut label on panel-item

- Bug: [2078113](https://bugzilla.mozilla.org/show_bug.cgi?id=2078113)
- Revision: [D330670](https://phabricator.services.mozilla.com/D330670)
- Committed on: 2026-10-06

### Skip the accesskey check on a menu that macOS shows natively

- Bug: [2073889](https://bugzilla.mozilla.org/show_bug.cgi?id=2073889)
- Revision: [D329780](https://phabricator.services.mozilla.com/D329780)
- Committed on: 2026-10-05

### Don't require an accesskey on a menuitem without a label

- Bug: [2073889](https://bugzilla.mozilla.org/show_bug.cgi?id=2073889)
- Revision: [D329565](https://phabricator.services.mozilla.com/D329565)
- Committed on: 2026-10-05

### Give an auto-accesskey item with no typeable letter or digit in its label an unused digit as its accesskey

- Bug: [2075142](https://bugzilla.mozilla.org/show_bug.cgi?id=2075142)
- Revision: [D328803](https://phabricator.services.mozilla.com/D328803)
- Committed on: 2026-10-05

### Give menu items marked auto-accesskey their label's first letter or digit as the accesskey, and mark extension menu items

panel-list gets the same support as menupopup, but nothing uses it there yet. It now imports both modules by chrome URL, which a content page can't load, so test_panel_list_shadow_node_anchor.html becomes a chrome test.

- Bug: [2074182](https://bugzilla.mozilla.org/show_bug.cgi?id=2074182)
- Revision: [D328788](https://phabricator.services.mozilla.com/D328788)
- Committed on: 2026-10-05

### Make listbox role usage on moz-fieldset pickers spec-compliant

Setting role=listbox on pickers worked before this. But this improves
their accessibility by ensuring that a role=listbox placed on them
doesn't get passed down onto fieldset or a slot, which the spec doesn't
allow.

- Bug: [2064546](https://bugzilla.mozilla.org/show_bug.cgi?id=2064546)
- Revision: [D325996](https://phabricator.services.mozilla.com/D325996)
- Committed on: 2026-10-01

### Read moz-option's label from its attribute when Fluent sets it before the property

- Bug: [2075787](https://bugzilla.mozilla.org/show_bug.cgi?id=2075787)
- Revision: [D329683](https://phabricator.services.mozilla.com/D329683)
- Committed on: 2026-09-29

### Wait for pending translations before checking a popup's accesskeys

- Bug: [2074127](https://bugzilla.mozilla.org/show_bug.cgi?id=2074127)
- Revision: [D329100](https://phabricator.services.mozilla.com/D329100)
- Committed on: 2026-09-29

### Add the missing text color tokens for background variants, and test that none goes missing again

The new tokens alias their component's base text color, so the sweep renders nothing differently: the two panel sites sit in arrow panels, which do not redefine --panel-text-color, and the urlbar box text color is inherit. With every variant paired, the rule's suggestion to fall back to the base text color can no longer fire, so it goes.

- Bug: [2075554](https://bugzilla.mozilla.org/show_bug.cgi?id=2075554)
- Revision: [D329153](https://phabricator.services.mozilla.com/D329153)
- Committed on: 2026-09-29

### Remove panel-list's workaround for bug 2066409

- Bug: [2071241](https://bugzilla.mozilla.org/show_bug.cgi?id=2071241)
- Revision: [D329608](https://phabricator.services.mozilla.com/D329608)
- Committed on: 2026-09-28

### Add moz-toggle disabled tokens to make it visually apparent in High Contrast Mode

- Bug: [2073363](https://bugzilla.mozilla.org/show_bug.cgi?id=2073363)
- Revision: [D327499](https://phabricator.services.mozilla.com/D327499)
- Committed on: 2026-09-25

### Shorten autocomplete row action button tooltips and rename button to 'More options'

More options button is hidden behind `browser.autocomplete.removeRecords.enabled` pref.

Separate button tooltip from accessible name. Hover tooltip is shortened while the
accessible name still names the row the button acts on.

Rename the button to "More options", matching `moz-button-more-options`, and other
surfaces.

- Bug: [2070598](https://bugzilla.mozilla.org/show_bug.cgi?id=2070598)
- Revision: [D327433](https://phabricator.services.mozilla.com/D327433)
- Committed on: 2026-09-25

### Update moz-page-nav HCM colors

- Bug: [1998241](https://bugzilla.mozilla.org/show_bug.cgi?id=1998241)
- Revision: [D321758](https://phabricator.services.mozilla.com/D321758)
- Committed on: 2026-09-25

### Sync panel-list open state when the popover is light-dismissed by the UA

panel-list opens its popover on mousedown (via moz-button), so no popover is open yet at pointerdown. When a press begins before the popover opens and is released on the page background, the UA light-dismisses the popover on pointerup without panel-list's hide() ever running. The `open` attribute is left set, so the list keeps painting via the `[open]` styles (display: block; position: absolute) once it drops out of the top layer, resolving its viewport-derived left/top against a positioned ancestor and landing in the wrong place (e.g. bottom-right on the Smart Window new tab).

Fix: register the popover `toggle` event in addHideListeners()/removeHideListeners() and, in handleEvent, force a hide() when newState is "closed" while `open` is still set. This clears the attribute, fires the `hidden` event and resets aria-expanded so a UA dismissal is kept in sync with panel-list's own state. Normal hide() paths remove the toggle listener before their queued toggle event fires, so there is no double-hide.

- Bug: [2071887](https://bugzilla.mozilla.org/show_bug.cgi?id=2071887)
- Revision: [D325924](https://phabricator.services.mozilla.com/D325924)
- Committed on: 2026-09-25

### Populate moz-select options from moz-option properties rather than attributes

setting-control passes option data to moz-option through Lit property
bindings, and moz-option reflects those properties to attributes
asynchronously. populateOptions read them back with getAttribute, so a
slotchange that ran before the reflection built an option list whose entries
had neither a value nor an iconSrc.

That left usePanelList false and no option matching the value the control had
already been given, so update() adopted the inner select's empty value and the
next populateOptions took the "default to first option" branch, committing the
first option in the list.

On about:preferences#search this showed up as the default search engine
dropdown displaying Google after a restart until the page was reloaded.
Reaching the bad state takes an option created for a moz-select that has
already rendered its slot, and that is the usual path here: getControlConfig
awaits every engine's icon before it returns any options, so setting-control
renders once with the empty list from defaultGetControlConfig and the options
are appended after that. Bug 2070217 comment 0 reports the problem with add-on
and OpenSearch engines only, not with app-provided ones.

update() still adopts the inner select's value when the option list changes.
That is deliberate: for a native select, a value that matches no option means
the browser has reset the selection, and following it is correct, as
testMozSelectModifyOptions asserts. Guarding it cannot distinguish that from a
transiently incomplete list, so the fix instead removes the only way the list
reaches that state.

- Bug: [2070217](https://bugzilla.mozilla.org/show_bug.cgi?id=2070217)
- Revision: [D324728](https://phabricator.services.mozilla.com/D324728)
- Committed on: 2026-09-25

### Keep moz-input focus rings tight to the border

In bug 2060287 the focus outline colour of the text inputs was corrected
by using our default focus outline, but we actually don't want the
offset for text inputs. This keeps the HCM fix but reverts pushing the
focus outline away from the input.

- Bug: [2074566](https://bugzilla.mozilla.org/show_bug.cgi?id=2074566)
- Revision: [D328933](https://phabricator.services.mozilla.com/D328933)
- Committed on: 2026-09-24

### Skip WebExtension items in the menu accesskey conflict check

An extension chooses its own accesskeys, so its items are marked and left out of the check whether or not they carry one.

- Bug: [2073853](https://bugzilla.mozilla.org/show_bug.cgi?id=2073853)
- Revision: [D327705](https://phabricator.services.mozilla.com/D327705)
- Committed on: 2026-09-24

### Report an error when a menupopup or panel-list has duplicate access keys or mixes items with and without access keys

The check runs in automation only. The browser-chrome harness fails the running test on an AccessKeyConflictError reported from any process, the way it already fails on an unhandled rejection; an ordinary console error only gets logged.

A popup with accesskey-conflicts-bug is skipped while that attribute names the bug tracking its conflicts. An item that shares its accesskey on purpose carries intended-duplicate-accesskey and is left out of the shared-key check. The message ends with the remedies for each problem it found, in order of preference.

- Bug: [2073853](https://bugzilla.mozilla.org/show_bug.cgi?id=2073853)
- Revision: [D327677](https://phabricator.services.mozilla.com/D327677)
- Committed on: 2026-09-24

### Fix message-bar close button clipping in narrow containers

.content's default flex min-width:auto was stopping it from shrinking
past its own content size, so in narrow contexts (e.g. the contextual
password manager sidebar at minimum width) the row overflowed and
pushed the close button out past the container, clipping its hover
and focus states against the ancestor's overflow:hidden.

Regressed by Bug 2054561, which added padding to .content that ate
into the room it had to shrink into.

- Bug: [2072199](https://bugzilla.mozilla.org/show_bug.cgi?id=2072199)
- Revision: [D326786](https://phabricator.services.mozilla.com/D326786)
- Committed on: 2026-09-23

### Correct ARIA attributes and selection logic for the sidebar launcher buttons

- Flatten the a11y tree of the tablist items (History, Synced Tabs, etc.), and give them a role of "tab" rather than "button".
- Ensure that the button linked to the active panel receives focus when the <button-group> is focused.
- Fix aria-label attributes so they describe the panel (i.e. "History"), rather than the action (i.e. "Open History").

- Bug: [2051182](https://bugzilla.mozilla.org/show_bug.cgi?id=2051182)
- Revision: [D326504](https://phabricator.services.mozilla.com/D326504)
- Committed on: 2026-09-23

### Let a mouse release over a panel-list item choose it in content documents

- Bug: [2070277](https://bugzilla.mozilla.org/show_bug.cgi?id=2070277)
- Revision: [D324382](https://phabricator.services.mozilla.com/D324382)
- Committed on: 2026-09-23

### Let a panel-list select an item by its first letter while focus is outside the panel

The Smartbar's mention panel moves focus to its editor before this runs, which is why the check asks what kind of element has focus and not where it sits; a XUL panel opened by mouse leaves focus on the body and keeps the letters.

An outer list and its open submenu both hear a keystroke made outside them through their document listeners, so the outer list leaves the letter to the submenu.

- Bug: [2068610](https://bugzilla.mozilla.org/show_bug.cgi?id=2068610)
- Revision: [D327661](https://phabricator.services.mozilla.com/D327661)
- Committed on: 2026-09-23

### Fix moz-toggle colors in HCM with Nova enabled

- Bug: [2072756](https://bugzilla.mozilla.org/show_bug.cgi?id=2072756)
- Revision: [D327238](https://phabricator.services.mozilla.com/D327238)
- Committed on: 2026-09-18

### Update attention dot color (light and dark modes)

- Bug: [2061802](https://bugzilla.mozilla.org/show_bug.cgi?id=2061802)
- Revision: [D325502](https://phabricator.services.mozilla.com/D325502)
- Committed on: 2026-09-16

### Select a panel-list item by the first letter of its label

- Bug: [2071756](https://bugzilla.mozilla.org/show_bug.cgi?id=2071756)
- Revision: [D325831](https://phabricator.services.mozilla.com/D325831)
- Committed on: 2026-09-16

### Stop deriving the notification bar's top border from the toolbar separator color

- Bug: [2070963](https://bugzilla.mozilla.org/show_bug.cgi?id=2070963)
- Revision: [D325586](https://phabricator.services.mozilla.com/D325586)
- Committed on: 2026-09-16

### Use design-system focus outline on moz-input-text

- Bug: [2060287](https://bugzilla.mozilla.org/show_bug.cgi?id=2060287)
- Revision: [D320280](https://phabricator.services.mozilla.com/D320280)
- Committed on: 2026-09-15

### Handle esc on secondary action button and SFF for autocomplete popups

- Bug: [2069071](https://bugzilla.mozilla.org/show_bug.cgi?id=2069071)
- Revision: [D324403](https://phabricator.services.mozilla.com/D324403)
- Committed on: 2026-09-15

### Always avoid text wrapping moz-support-links

- Bug: [2068791](https://bugzilla.mozilla.org/show_bug.cgi?id=2068791)
- Revision: [D323122](https://phabricator.services.mozilla.com/D323122)
- Committed on: 2026-09-14

### Reset aria-expanded on the previous anchor when a panel-list reopens by another

- Bug: [2071169](https://bugzilla.mozilla.org/show_bug.cgi?id=2071169)
- Revision: [D325294](https://phabricator.services.mozilla.com/D325294)
- Committed on: 2026-09-14

### Message bar spec update for Nova

- Bug: [2054561](https://bugzilla.mozilla.org/show_bug.cgi?id=2054561)
- Revision: [D311913](https://phabricator.services.mozilla.com/D311913)
- Committed on: 2026-09-11

### Remove moz-input-box

Thunderbird's compose window was the last consumer outside this repo; it moved off in bug 2066237, which has landed in comm-central.

The urlbar's a11y-checks exemption goes with it, since the wrapper no longer carries the combobox role that the check keyed on; the old searchbar still does.

- Bug: [1586591](https://bugzilla.mozilla.org/show_bug.cgi?id=1586591)
- Revision: [D321477](https://phabricator.services.mozilla.com/D321477)
- Committed on: 2026-09-11

### Record appearance and native-theme changes from the theme picker

Record each appearance and native-theme change with its selected value,
source, and layout.

Record direct updates locally. Record remote updates after the parent
applies them.

Keep theme selection in ThemesList and preserve its per-source
attribution.

- Bug: [2069172](https://bugzilla.mozilla.org/show_bug.cgi?id=2069172)
- Revision: [D324462](https://phabricator.services.mozilla.com/D324462)
- Committed on: 2026-09-10

### Record every theme-picker shown event

Remove shared client-side deduplication so every ThemePicker.shown()
call records one event with source and layout.

Consumers still decide when a picker is shown. Reporting can aggregate
repeated events later.

- Bug: [2069519](https://bugzilla.mozilla.org/show_bug.cgi?id=2069519)
- Revision: [D324461](https://phabricator.services.mozilla.com/D324461)
- Committed on: 2026-09-10

### Fix screen reader announcement and labeling in theme picker

The light/dark/device group in the theme picker had no accessible name for screen readers, and its buttons had their role and selected state on a wrapper element instead of the button that gets focused.

- Bug: [2058886](https://bugzilla.mozilla.org/show_bug.cgi?id=2058886)
- Revision: [D323767](https://phabricator.services.mozilla.com/D323767)
- Committed on: 2026-09-10

### Allow --panel-separator-color as a border color in use-design-tokens

The token is a color, but the generated semantic categories file it under box-shadow, so no border category picks it up and every consumer draws its separator through a disable comment.

- Bug: [2070779](https://bugzilla.mozilla.org/show_bug.cgi?id=2070779)
- Revision: [D323736](https://phabricator.services.mozilla.com/D323736)
- Committed on: 2026-09-10

### Don't fire moz-segmented-control change events when unchanged

- Bug: [2070728](https://bugzilla.mozilla.org/show_bug.cgi?id=2070728)
- Revision: [D324800](https://phabricator.services.mozilla.com/D324800)
- Committed on: 2026-09-10

### Draw the panel-list separator as a border

The separator box shrinks to the line it draws. At fractional device pixel ratios the border paints one device pixel where the background covered 1.25 or 1.5 of them, so content below the separator moves up by the difference.

- Bug: [2069386](https://bugzilla.mozilla.org/show_bug.cgi?id=2069386)
- Revision: [D323735](https://phabricator.services.mozilla.com/D323735)
- Committed on: 2026-09-10

### Give the surfaces that paint a token background a text color

Most of these are value-neutral in the default theme, where the text token resolves to the color the surface already inherited and the background token is often a currentColor wash of it; they take effect under forced colors, a lightweight theme and Nova. Visible by default are the app menu's sync-setup button in light mode, about:welcome's selection flair, which was rendering white text on a pale violet fill, the Top Sites edit dialog, taking CanvasText from the UA sheet, and Proton's urlbar result-menu button, where Nova's already carries the color. smartwindow-panel-list also gains the text counterpart of the button hover background it remaps into the panel's palette.

- Bug: [2068024](https://bugzilla.mozilla.org/show_bug.cgi?id=2068024)
- Revision: [D322595](https://phabricator.services.mozilla.com/D322595)
- Committed on: 2026-09-10

### Update moz-input-color background-color token in active state (dark mode)

- Bug: [2067928](https://bugzilla.mozilla.org/show_bug.cgi?id=2067928)
- Revision: [D324778](https://phabricator.services.mozilla.com/D324778)
- Committed on: 2026-09-10

### Keep moz-visual-picker items from moving when hovered at fractional display scaling

- Bug: [2068491](https://bugzilla.mozilla.org/show_bug.cgi?id=2068491)
- Revision: [D324521](https://phabricator.services.mozilla.com/D324521)
- Committed on: 2026-09-10

### Fix HTML example in moz-label README

There's a new HTML snippet in the moz-label README that's parsed as JSX
so should be using a JS style object but it's authored as CSS.

- Bug: [2070416](https://bugzilla.mozilla.org/show_bug.cgi?id=2070416)
- Revision: [D324519](https://phabricator.services.mozilla.com/D324519)
- Committed on: 2026-09-09

### Use correct HCM styles for moz-toggle

- Bug: [2053916](https://bugzilla.mozilla.org/show_bug.cgi?id=2053916)
- Revision: [D318232](https://phabricator.services.mozilla.com/D318232)
- Committed on: 2026-09-08

### Fix keyboard/screen reader accessibility for autocomplete secondary actions

- Bug: [2068249](https://bugzilla.mozilla.org/show_bug.cgi?id=2068249)
- Revision: [D323053](https://phabricator.services.mozilla.com/D323053)
- Committed on: 2026-09-08

### Declare the two browser element properties the tabbrowser sets

Declaring the fields without initializers keeps them undefined, which browser_tab_sharing_state.js asserts.

- Bug: [2069199](https://bugzilla.mozilla.org/show_bug.cgi?id=2069199)
- Revision: [D323464](https://phabricator.services.mozilla.com/D323464)
- Committed on: 2026-09-08

### Convert urlbar context menu to use panel-list

- Bug: [2047987](https://bugzilla.mozilla.org/show_bug.cgi?id=2047987)
- Revision: [D310018](https://phabricator.services.mozilla.com/D310018)
- Committed on: 2026-09-07

### Preserve an input's undo history across value setters via a preserveundohistory attribute

The XUL-parent heuristic goes away, so the findbar, searchbar and smartbar inputs take the attribute to keep the behavior they had. The searchbar's escape-to-revert calls editor.undoAll(), so it needs the value setters to be undoable, not just the history to survive.

- Bug: [2069367](https://bugzilla.mozilla.org/show_bug.cgi?id=2069367)
- Revision: [D324083](https://phabricator.services.mozilla.com/D324083)
- Committed on: 2026-09-07

### Style SFF autocomplete row item

- Update the SFF autocomplete with its Figma style
- Make the summary pills (when we have more than 2 sources) and the edit button clickable and focusable via keyboard
- Add a aria-label that changes depending on the status of the SFF trigger status (loading/fill/not able to find sources) - this is needed because the content from the richlistitem is not visible to screen readers (per my understanding)

- Bug: [2061059](https://bugzilla.mozilla.org/show_bug.cgi?id=2061059)
- Revision: [D318806](https://phabricator.services.mozilla.com/D318806)
- Committed on: 2026-09-04

### Record theme-picker shown telemetry

Emit `theme_picker.shown`to unblock HNT in Bug 2066344.
`ThemePicker.shown()` should be called from the consumer once a theme
picker is visible.

Currently `ThemePickerChild.shown` records at most one event per actor.
This prevents repeated customize-panel openings from inflating the count
while also allowing separate tabs and windows to record their own event.
This is because we currently want to know if a theme picker was
interacted with at all.

We handle the deduplication in the actor rather than a chrome theme
module. This allows us to record the event per document instead of per
browser window.

`session` stays unpopulated and will be addressed in a follow up bug.

- Bug: [2052547](https://bugzilla.mozilla.org/show_bug.cgi?id=2052547)
- Revision: [D322484](https://phabricator.services.mozilla.com/D322484)
- Committed on: 2026-09-04

### Populate layout at the remaining updateThemeState callers

The direct theme controller sends its host's layout, while the addons
theme picker only sends "full" for the layout.

- Bug: [2052547](https://bugzilla.mozilla.org/show_bug.cgi?id=2052547)
- Revision: [D321106](https://phabricator.services.mozilla.com/D321106)
- Committed on: 2026-09-04

### Thread installsource and layout through theme-picker actor messages

By threading installsource and layout through the actor messages, remote
pickers can record their hosting surface and their layout.

- Bug: [2052547](https://bugzilla.mozilla.org/show_bug.cgi?id=2052547)
- Revision: [D321105](https://phabricator.services.mozilla.com/D321105)
- Committed on: 2026-09-04

### Provide a mechanism for using center cropping on HTML labels in privileged documents and syntactic sugar to use it with moz-label

- Bug: [1844148](https://bugzilla.mozilla.org/show_bug.cgi?id=1844148)
- Revision: [D313578](https://phabricator.services.mozilla.com/D313578)
- Committed on: 2026-09-03

### Don't run mach newtab bundle on buildtokens

The newtab bundle is now generated when it's needed so we don't need to
run the bundle in buildtokens to apply the changes. The _tokens.scss
file is still being updated by the regular buildtokens command.

- Bug: [2068748](https://bugzilla.mozilla.org/show_bug.cgi?id=2068748)
- Revision: [D323048](https://phabricator.services.mozilla.com/D323048)
- Committed on: 2026-09-03

### Handle rejection of the video controls widget's fire-and-forget play() calls

- Bug: [2058923](https://bugzilla.mozilla.org/show_bug.cgi?id=2058923)
- Revision: [D315597](https://phabricator.services.mozilla.com/D315597)
- Committed on: 2026-09-02

### Update styling for edit sources dialog for SFF

- Bug: [2061358](https://bugzilla.mozilla.org/show_bug.cgi?id=2061358)
- Revision: [D320505](https://phabricator.services.mozilla.com/D320505)
- Committed on: 2026-09-02

### Restore the scrollbar in menulist popups

A vertical arrowscrollbox hides its scrollbar, and the menulist rule set the scrollbox's overflow but not its scrollbar-width, so the popup kept scrolling with nothing to drag. Narrowing the overflow declaration to overflow-y crops a menuitem wider than the popup rather than scrolling it sideways. The declarations stay unconditional, so the popup is scrollable in its first frame; the arrowscrollbox only sets [overflowing] a frame later, from a ResizeObserver.

- Bug: [2067366](https://bugzilla.mozilla.org/show_bug.cgi?id=2067366)
- Revision: [D322351](https://phabricator.services.mozilla.com/D322351)
- Committed on: 2026-09-02

### Update moz-input-text and -search styles

- Bug: [2057960](https://bugzilla.mozilla.org/show_bug.cgi?id=2057960)
- Revision: [D317394](https://phabricator.services.mozilla.com/D317394)
- Committed on: 2026-09-01

### Restore select-control container roles

Bug 2037052 stopped the host from supplying its child container role.
Now we move that role to the inner fieldset and set the role
accordingly.

Even though role="listbox|tablist" is technically not allowed on a
fieldset element (WCAG spec), we allow that assignment because in Gecko
the role assignment gives functionally correct semantics and behavior.
See Bug 2050157 Comment 10 for more info.

- Bug: [2050157](https://bugzilla.mozilla.org/show_bug.cgi?id=2050157)
- Revision: [D319621](https://phabricator.services.mozilla.com/D319621)
- Committed on: 2026-09-01

### Add pref-gated secondary actions to autocomplete dropdown

- Bug: [2066793](https://bugzilla.mozilla.org/show_bug.cgi?id=2066793)
- Revision: [D321696](https://phabricator.services.mozilla.com/D321696)
- Committed on: 2026-09-01

### update select border color

Imports `select-border-color` token from Figma and applies to moz-select
so that the default border uses the interactive gray instead of purple.

- Bug: [2065674](https://bugzilla.mozilla.org/show_bug.cgi?id=2065674)
- Revision: [D320604](https://phabricator.services.mozilla.com/D320604)
- Committed on: 2026-09-01

### Excessive bottom spacing inside warning banner when title wraps to two lines -

- Bug: [2066792](https://bugzilla.mozilla.org/show_bug.cgi?id=2066792)
- Revision: [D322424](https://phabricator.services.mozilla.com/D322424)
- Committed on: 2026-09-01

### Add required styles for moz-input-text and other moz-input-* components

- Bug: [2054550](https://bugzilla.mozilla.org/show_bug.cgi?id=2054550)
- Revision: [D316191](https://phabricator.services.mozilla.com/D316191)
- Committed on: 2026-09-01

### Match moz-input-search clear button radius to the search field

- Bug: [2061289](https://bugzilla.mozilla.org/show_bug.cgi?id=2061289)
- Revision: [D319227](https://phabricator.services.mozilla.com/D319227)
- Committed on: 2026-08-31

### Remove the primitive dimension design tokens

Every token keeps its resolved value. The panel promo gaps move onto the rem-based space scale, so they follow chrome's system-font root instead of a fixed 2px and 8px, dropping the stylelint suppressions they carried.

The Nova overrides for the item sizes and the medium icon size now repeat the brand literals, so `mach buildtokens` prunes them; about:newtab reads both from the ungated foundation layer.

Inlining the literals also exposes former dimension aliases to the stylelint autofix map, giving several raw pixel values a fix they lacked. One of them, 40px, lands on a component-specific token; bug 2067337 covers that.

- Bug: [2033008](https://bugzilla.mozilla.org/show_bug.cgi?id=2033008)
- Revision: [D321801](https://phabricator.services.mozilla.com/D321801)
- Committed on: 2026-08-28

### Fix persisting edit icon on previously hovered item in passwords dropdown

- Bug: [2058133](https://bugzilla.mozilla.org/show_bug.cgi?id=2058133)
- Revision: [D320455](https://phabricator.services.mozilla.com/D320455)
- Committed on: 2026-08-27

### Prevent Figma import from incorrectly updating tokens

Rather than attempting a brittle, automated approach, this uses a more explicit case-by-case mechanism for indicating when tokens should ignore the values coming from Figma.

For tokens that should use the base values, the "ignoreFigma" property will prevent values from Figma being written to `*.nova.tokens.json` files. Tokens with "nova" overrides in base `*.tokens.json` files will also ignore values from Figma, and I've added comments for each explaining why they are ignored or added where they are (some just don't exist in Figma yet).

When running `mach buildtokens`, all the tokens that are being ignored get printed to the console, so we can use that information to fix/add tokens in Figma to reduce the number of tokens that ignore Figma.

- Bug: [2046189](https://bugzilla.mozilla.org/show_bug.cgi?id=2046189)
- Revision: [D313896](https://phabricator.services.mozilla.com/D313896)
- Committed on: 2026-08-27

### Part 4: Standardize Nova token overrides in JSON files

- Bug: [2049439](https://bugzilla.mozilla.org/show_bug.cgi?id=2049439)
- Revision: [D318797](https://phabricator.services.mozilla.com/D318797)
- Committed on: 2026-08-27

### Part 3: Move Nova token definitions from figma-import.mjs into JSON files

- Bug: [2049439](https://bugzilla.mozilla.org/show_bug.cgi?id=2049439)
- Revision: [D318796](https://phabricator.services.mozilla.com/D318796)
- Committed on: 2026-08-27

### Part 2: Fix token structure issues

- Mixed units are not allowed in `calc` functions, so those have been split into multiple tokens
- Using default light/dark instead of "brand" field organizes text tokens better and doesn't affect newtab's build output

- Bug: [2049439](https://bugzilla.mozilla.org/show_bug.cgi?id=2049439)
- Revision: [D318795](https://phabricator.services.mozilla.com/D318795)
- Committed on: 2026-08-27

### moz-breadcrumb has inconsistent focus outline styles

- Bug: [2060290](https://bugzilla.mozilla.org/show_bug.cgi?id=2060290)
- Revision: [D319553](https://phabricator.services.mozilla.com/D319553)
- Committed on: 2026-08-27

### Make image icons work in native menubar

Move the native menubar items out of the "tools" menu, since they don't
need to be, and menus connect their menuitems lazily, which would
prevent potential styling with e.g. context fill.

If we wanted to support that of course we'd need to load menu.css and co
in the hidden window, but...

- Bug: [2064930](https://bugzilla.mozilla.org/show_bug.cgi?id=2064930)
- Revision: [D321011](https://phabricator.services.mozilla.com/D321011)
- Committed on: 2026-08-27

### Let the form autocomplete popup follow the input's color scheme

The chrome-input path clears both inline properties, so the shared popup stops carrying a content field's scheme and direction into the save-password doorhanger. That and the per-element scheme together supersede #PopupAutoComplete's content-preferred-color-scheme rule.

- Bug: [2066893](https://bugzilla.mozilla.org/show_bug.cgi?id=2066893)
- Revision: [D321690](https://phabricator.services.mozilla.com/D321690)
- Committed on: 2026-08-27

### Clear pointer selection when pointer moves between rows

- Bug: [2065558](https://bugzilla.mozilla.org/show_bug.cgi?id=2065558)
- Revision: [D320492](https://phabricator.services.mozilla.com/D320492)
- Committed on: 2026-08-26

### Use correct HCM colors for primary button

- Bug: [2050533](https://bugzilla.mozilla.org/show_bug.cgi?id=2050533)
- Revision: [D318514](https://phabricator.services.mozilla.com/D318514)
- Committed on: 2026-08-26

### Leave the host element's overflow alone when the panel-list is a popover

The clamp is behavior-neutral for a popover: it is restored before `showPopover()`, so it never covers the one paint the panel contributes overflow to the host on, and during the window it does cover, the panel contributes none.

- Bug: [2066403](https://bugzilla.mozilla.org/show_bug.cgi?id=2066403)
- Revision: [D321212](https://phabricator.services.mozilla.com/D321212)
- Committed on: 2026-08-26

### Migrate various actors to moz-src

- Bug: [2065430](https://bugzilla.mozilla.org/show_bug.cgi?id=2065430)
- Revision: [D320388](https://phabricator.services.mozilla.com/D320388)
- Committed on: 2026-08-26

### Implement label truncation with ellipsis in moz-segmented-control

- Bug: [2049732](https://bugzilla.mozilla.org/show_bug.cgi?id=2049732)
- Revision: [D318135](https://phabricator.services.mozilla.com/D318135)
- Committed on: 2026-08-25

### Map title onto inner controls in MozBaseInputElement subclasses

Forward the mapped title property to the inner focusable input/button so tooltips and accessible descriptions reach the control, matching moz-button.

- Bug: [2053124](https://bugzilla.mozilla.org/show_bug.cgi?id=2053124)
- Revision: [D315609](https://phabricator.services.mozilla.com/D315609)
- Committed on: 2026-08-24

### Update Lit to lit@3.3.3

- Bug: [1861496](https://bugzilla.mozilla.org/show_bug.cgi?id=1861496)
- Revision: [D192009](https://phabricator.services.mozilla.com/D192009)
- Committed on: 2026-08-24

### Ignore panel-list.show() while the list is open

Setting `open` on an already-open list fires no attributeChangedCallback, so a re-show never reaches onShow() or setAlign(). Nothing can depend on show() to re-anchor an open list: `SmartbarInputUtils.updatePanel()` re-shows on every keystroke, and it re-anchors through its own `#reposition()`, which reads its own anchor element rather than `lastAnchorNode`.

- Bug: [2064772](https://bugzilla.mozilla.org/show_bug.cgi?id=2064772)
- Revision: [D319881](https://phabricator.services.mozilla.com/D319881)
- Committed on: 2026-08-24

### Don't paint a panel-list's own surface inside a XUL panel

The panel's `::part(content)` already paints the background and text color, casts the shadow, and rounds and clips the corners. The switcher's list was casting a second shadow identical to the panel's, and the migration wizard's, which has no styling of its own, was painting a second background.

- Bug: [2032017](https://bugzilla.mozilla.org/show_bug.cgi?id=2032017)
- Revision: [D320143](https://phabricator.services.mozilla.com/D320143)
- Committed on: 2026-08-24

### Gate panel-list's click-on-mouseup on an explicit attribute instead of the anchor's role

Behavior-neutral: the new attribute is set on the two panel-lists whose anchors carry role="combobox" today, the search mode switcher's and moz-select's.

- Bug: [2062896](https://bugzilla.mozilla.org/show_bug.cgi?id=2062896)
- Revision: [D319167](https://phabricator.services.mozilla.com/D319167)
- Committed on: 2026-08-22

### Add Smart Form Fill autocomplete row item to trigger SFF

- Bug: [2058221](https://bugzilla.mozilla.org/show_bug.cgi?id=2058221)
- Revision: [D316453](https://phabricator.services.mozilla.com/D316453)
- Committed on: 2026-08-22

### Nest design tokens output

- Bug: [1879900](https://bugzilla.mozilla.org/show_bug.cgi?id=1879900)
- Revision: [D320325](https://phabricator.services.mozilla.com/D320325)
- Committed on: 2026-08-22

### Explicitly disable user-selection for moz-urlbar, moz-button, and panel-list

xul.css has :root { user-select: none; }, but in about:newtab xul.css is not loaded, so things like the search mode switcher button, panel-list contents, and other urlbar elements like the go button become use-selectable, which is odd for a widgets that are basically native to Firefox.

- Bug: [2065332](https://bugzilla.mozilla.org/show_bug.cgi?id=2065332)
- Revision: [D320296](https://phabricator.services.mozilla.com/D320296)
- Committed on: 2026-08-21

### Reformat moz-label accesskeys when the label text changes while not observing

- Bug: [2045289](https://bugzilla.mozilla.org/show_bug.cgi?id=2045289)
- Revision: [D319248](https://phabricator.services.mozilla.com/D319248)
- Committed on: 2026-08-20

### Use moz-src for sessionstore

- Bug: [2062783](https://bugzilla.mozilla.org/show_bug.cgi?id=2062783)
- Revision: [D317956](https://phabricator.services.mozilla.com/D317956)
- Committed on: 2026-08-20

### Keep moz-box-link description out of accessible name

Move the visible description outside the anchor and use aria-describedby for the description and "Opens in a new tab" so screen readers announce both after the link name, not as part of the name. Keep the title tooltip for users who may not see the link icon.

- Bug: [2052179](https://bugzilla.mozilla.org/show_bug.cgi?id=2052179)
- Revision: [D312830](https://phabricator.services.mozilla.com/D312830)
- Committed on: 2026-08-19

### Left and right arrow keys move focus between popup notification footer buttons

- Bug: [2043523](https://bugzilla.mozilla.org/show_bug.cgi?id=2043523)
- Revision: [D318457](https://phabricator.services.mozilla.com/D318457)
- Committed on: 2026-08-19

### Stop the round container icon background from clipping the icon itself

- Bug: [2063261](https://bugzilla.mozilla.org/show_bug.cgi?id=2063261)
- Revision: [D319559](https://phabricator.services.mozilla.com/D319559)
- Committed on: 2026-08-18

### Fix Reversing Tabs in Split View Permanently Breaks Ctrl+F

Root Cause: MozTabpanels.setSplitViewActive() uses moveBefore() to reorder panels in DOM order. The default behavior of a custom element, when reparented, is to fire off a disconnectedCallback() -> connectedCallback() sequence. This means that reordering a split view causes unnecessary destroying and rebuilding the findbar.

Fix: Define connectedMoveCallback() to be a no-op, so that moveBefore() completes without unintended side effects. Similar to the fix for Bug 2007742.

- Bug: [2056718](https://bugzilla.mozilla.org/show_bug.cgi?id=2056718)
- Revision: [D318144](https://phabricator.services.mozilla.com/D318144)
- Committed on: 2026-08-18

### Container site association UI

- Bug: [2062779](https://bugzilla.mozilla.org/show_bug.cgi?id=2062779)
- Revision: [D317944](https://phabricator.services.mozilla.com/D317944)
- Committed on: 2026-08-18

### Part 2: Add support for importing from the Figma cache

- Bug: [2056688](https://bugzilla.mozilla.org/show_bug.cgi?id=2056688)
- Revision: [D318793](https://phabricator.services.mozilla.com/D318793)
- Committed on: 2026-08-17

### Part 1: Support importing a subset of Figma tokens

This provides a way to import only some tokens from Figma, either
through the `--match` flag (substring match) or by editing a list of
tokens that would be imported (default). You can import all tokens by
passing `--all`.

- Bug: [2056688](https://bugzilla.mozilla.org/show_bug.cgi?id=2056688)
- Revision: [D313728](https://phabricator.services.mozilla.com/D313728)
- Committed on: 2026-08-17

### ensure theme-picker responds to external data changes

There's a lot going on here that impacts a few different teams so I'll try to summarize the changes:

* Send theme-picker events to the window rather than directly to the instance to handle cases where we have multiple theme pickers on the same page and want them to stay in sync (i.e. new tab)
* Add an integration test to ensure the new tab theme pickers stay in sync. This has the side effect of adding some (additional?) test coverage for the theme picker in new tab more generally.
* Add pref listeners so that theme-pickers will respond to external changes (i.e. directly changing a pref in about:config or enabling a theme via about:addons)
* Add an integration test to ensure this is working as expected in about:editprofile.

- Bug: [2056950](https://bugzilla.mozilla.org/show_bug.cgi?id=2056950)
- Revision: [D314685](https://phabricator.services.mozilla.com/D314685)
- Committed on: 2026-08-13

### Don't let the mouseup that follows a contextmenu event dismiss the panel-list it opened

A contextmenu event is dispatched during the button press on Linux and macOS, so a
panel-list opened from one is already an auto popover when the button is released,
and that release light-dismisses it. At the pointerdown no auto popover was open
yet, so the document's popover pointerdown target was never recorded; at the
pointerup the release target has no popover ancestor either, so the two match and
HidePopoverStackUntil hides the whole auto popover stack. Since that happens
natively, hide() never runs and the open attribute stays set, so the element state
desyncs from the popover state.

Opening as a manual popover keeps the panel in the top layer but out of the auto
popover stack, so light dismiss leaves it alone. What's worth checking is that the
listeners addHideListeners() already installs cover everything light dismiss did:
outside mousedown, Escape, focus changes, scroll, resize and window blur.

The test drives the whole sequence through the widget path, since a trusted
contextmenu event is a PointerEvent and constructing one as a MouseEvent asserts
in debug builds. That also makes the release reproduce the dismissal, so the
assertions that the panel survives it fail without the fix.

- Bug: [2061668](https://bugzilla.mozilla.org/show_bug.cgi?id=2061668)
- Revision: [D317046](https://phabricator.services.mozilla.com/D317046)
- Committed on: 2026-08-13

### Update icons for theme picker

The theme picker was showing placeholder weather icons for the light,
dark, and device options. The picker now uses the intended sun, moon,
and local-host icons from the design system.

- Bug: [2052548](https://bugzilla.mozilla.org/show_bug.cgi?id=2052548)
- Revision: [D317645](https://phabricator.services.mozilla.com/D317645)
- Committed on: 2026-08-12

### Use native rendering for checkbox / radio again

The difference is rather minor, and there's value on not rendering our
own checkboxes (such like this bug, or in general checkboxes / radio
buttons looking the same for users in websites and in our UI).

Note that the color still matches the nova accent color.

- Bug: [2062361](https://bugzilla.mozilla.org/show_bug.cgi?id=2062361)
- Revision: [D317896](https://phabricator.services.mozilla.com/D317896)
- Committed on: 2026-08-12

### Import moz-page-nav tokens from Figma

- Bug: [2057241](https://bugzilla.mozilla.org/show_bug.cgi?id=2057241)
- Revision: [D313729](https://phabricator.services.mozilla.com/D313729)
- Committed on: 2026-08-11

### Rework instances of :root:has() in sidebar.css and content-area.css to resolve perf regression

- Bug: [2054065](https://bugzilla.mozilla.org/show_bug.cgi?id=2054065)
- Revision: [D316841](https://phabricator.services.mozilla.com/D316841)
- Committed on: 2026-08-07

### Restore panel focus across shadow roots so the address bar keeps focus when the password doorhanger closes

Bug 2034256 moved the save/update password doorhanger's username and
password inputs into shadow roots. panel.js's on_popuphidden decides
whether focus needs restoring by walking parentNode up from the focused
element to the panel, which stops at the ShadowRoot, so focus was never
returned to the content browser. That was worked around in
LoginManagerPrompter by calling browser.focus() on "dismissed", which
also ran when the doorhanger rolled up from an address bar click and
stole focus back from the urlbar, leaving the URL unselected.

Walk out of shadow roots in on_popuphidden and drop the workaround.

- Bug: [2049698](https://bugzilla.mozilla.org/show_bug.cgi?id=2049698)
- Revision: [D316188](https://phabricator.services.mozilla.com/D316188)
- Committed on: 2026-08-06

### ensure theme-picker reflects device appearance pref

- Bug: [2056349](https://bugzilla.mozilla.org/show_bug.cgi?id=2056349)
- Revision: [D313217](https://phabricator.services.mozilla.com/D313217)
- Committed on: 2026-08-06

### Add a stylelint rule for :has()

See bug 2054065 for an example of what we're trying to prevent.

- Bug: [2060862](https://bugzilla.mozilla.org/show_bug.cgi?id=2060862)
- Revision: [D316551](https://phabricator.services.mozilla.com/D316551)
- Committed on: 2026-08-06

### Teach the code that looks for the first scrollable frame to give a displayport about the tab bar scroller

MaybeCreateDisplayPortInFirstScrollFrameEncountered gives a displayport to the
first async scrollable frame it finds, so that frame is ready for APZ before
anything scrolls it. It skips tabbrowser-arrowscrollbox entirely. That was
correct when bug 1755290 added the bail out, because <scrollbox> was
overflow: hidden and so never WantAsyncScroll(). Bug 1899582 gave the vertical
tab strip's scrollbox overflow-y: auto, and bug 2059794 moves that into
arrowscrollbox.css gated on [overflowing], so the tab bar does contain an async
scrollable element now.

The strip therefore has only the minimal displayport from
ShouldActivateAllScrollFrames(), which with apz.prefer_jank_minimal_displayports
suppresses the async scroll offset until APZ requests a content repaint. It gets
a non-minimal one the first time it is scrolled. The bail out does not prevent
the strip from getting a displayport, only from having one before that first
scroll.

The arrowscrollbox's scroll container is a direct child frame and every tab
lives inside it, so scanning only the direct children finds it without walking
the tabs. That preserves the optimization bug 1755290 added, which was measured
at roughly 15% of the parent-process time to open a new tab in a session with
many tabs.

- Bug: [2059800](https://bugzilla.mozilla.org/show_bug.cgi?id=2059800)
- Revision: [D315780](https://phabricator.services.mozilla.com/D315780)
- Committed on: 2026-08-04

### Add dismissable button to promo button

- Bug: [2049002](https://bugzilla.mozilla.org/show_bug.cgi?id=2049002)
- Revision: [D314167](https://phabricator.services.mozilla.com/D314167)
- Committed on: 2026-08-04

### Use native scrolling in vertical arrowscrollboxes

The widget already delegates the actual scrolling to the platform (scrollBy,
scrollIntoView, scroll-behavior), but it intercepts every wheel and touchmove
event and drives the offset from script, so the tab strip and menus get neither
APZ momentum nor the OS wheel settings.

Vertical mode is the part we can hand over today: give the scrollbox a real
overflow so it becomes a scroll container, and stop listening for input there.
Horizontal mode still needs platform work -- the mousewheel autodir opt-in only
takes effect on the APZ path, and APZ doesn't autodir pan gestures at all -- so
it keeps scrolling from script.

Worth checking:

- Vertical mode registers no wheel or touch listeners at all, rather than
  ignoring the events, because an APZ-aware listener would make APZ wait for the
  main thread before it can scroll. That is also why the tabs' own wheel-type
  listeners are registered only while toolkit.tabbox.switchByScrolling is
  enabled, and why a popup's hit test stops reporting APZ_AWARE_LISTENERS.

- The scrollbox only becomes a scroll container while [overflowing]. That keeps
  the widget's "don't consume the event if we can't scroll" semantics, and keeps
  every menu that fits on screen from getting an APZ scroll frame.

- The scrollbar and the overscroll effect are both off by default, so menus keep
  their current look and feel. The vertical tab strip opts into both: there the
  overscroll is the feedback for reaching the end of a wheel or touch scroll, and
  it uses contain so it doesn't chain to an ancestor.

- A wheel notch now scrolls the OS line count times the font line height, not a
  whole tab row, and the platform caps one event at one page. That is the point
  of the bug, but it does make wheel scrolling finer; the two tests that asserted
  the old script-computed distances are updated accordingly. Item-boundary
  alignment survives on the paths that are still script-driven: the scroll arrows
  and keyboard paging.

- Switching tabs by scrolling relied on the widget consuming the wheel event.
  Preventing the legacy scroll event's default action propagates back to the
  wheel event it came from, which is what keeps the tabs from scrolling as well
  as switching.

- Bug: [2059794](https://bugzilla.mozilla.org/show_bug.cgi?id=2059794)
- Revision: [D315665](https://phabricator.services.mozilla.com/D315665)
- Committed on: 2026-08-04

### fix moz-checkbox vertical alignment on windows

- Bug: [2052068](https://bugzilla.mozilla.org/show_bug.cgi?id=2052068)
- Revision: [D315296](https://phabricator.services.mozilla.com/D315296)
- Committed on: 2026-08-03

### Let keyboard users Tab to the edit button in login autocomplete rows

- Bug: [2052154](https://bugzilla.mozilla.org/show_bug.cgi?id=2052154)
- Revision: [D313266](https://phabricator.services.mozilla.com/D313266)
- Committed on: 2026-07-31

### Add hover state to theme picker items

Hovering an unchecked theme picker item now shows a ring using the
selected border color at 40 percent opacity and the same width as
the selected state.

- Bug: [2053465](https://bugzilla.mozilla.org/show_bug.cgi?id=2053465)
- Revision: [D314048](https://phabricator.services.mozilla.com/D314048)
- Committed on: 2026-07-31

### Fix ordering of datetime edit fields in RTL builds, part 2

The first patch fixed this for EN builds set to RTL, but not for AR builds. We only need to set `unicode-bidi: embed` to maintain the field ordering; the directionality does not need to be changed and is what was causing this issue. See the bug comments for verification.

- Bug: [1804663](https://bugzilla.mozilla.org/show_bug.cgi?id=1804663)
- Revision: [D305915](https://phabricator.services.mozilla.com/D305915)
- Committed on: 2026-07-31

### Convert `selected` to a standard boolean attribute for the remaining XUL select-control widgets

Follow-up to bug 1849907, which did this for tabbox `<tab>` and taught the a11y
engine to classify XUL `selected` changes by attribute presence. This brings
richlistitem, radio and menulist selection in line: selecting now writes
`selected=""` rather than `selected="true"`.

Behavior is unchanged provided every consumer tests for presence rather than
the value "true", which is what's worth checking here:

- The theme richlistbox rules move from `[selected="true"]` to `[selected]`;
  markup still spelling out `selected="true"` keeps matching either way.
- The handlers view in Settings looked up the selected action with an
  (unquoted) `[selected=true]` selector, so it silently stopped finding one and
  left the action label blank. The `querySelector` scope is the row's
  descendants, so relaxing it to `[selected]` can't pick up the row's own
  selection state.
- menulist's initial selection scan needs the `"*"` wildcard so it also finds
  items selected programmatically before the popup is (re-)initialized.
- The C++ side -- XULButtonElement's checked state and the a11y selection
  events -- already keys off attribute presence.

The `listitem` widget named in the bug no longer exists.

- Bug: [2052180](https://bugzilla.mozilla.org/show_bug.cgi?id=2052180)
- Revision: [D314562](https://phabricator.services.mozilla.com/D314562)
- Committed on: 2026-07-30

### Fix persisting previews and scroll up behaviour when mouse leaves autocomplete dropdown panel

- Bug: [2057175](https://bugzilla.mozilla.org/show_bug.cgi?id=2057175)
- Revision: [D313831](https://phabricator.services.mozilla.com/D313831)
- Committed on: 2026-07-30

### Fix new sidebar: Tab key focuses individual history/bookmark items

Only the active row of a `<sidebar-tab-list>` or `<sidebar-bookmark-list>` should be a tab stop. Other rows are reachable using arrow keys.

- Bug: [2046673](https://bugzilla.mozilla.org/show_bug.cgi?id=2046673)
- Revision: [D313049](https://phabricator.services.mozilla.com/D313049)
- Committed on: 2026-07-30

### Move theme-picker strings out of locales-preview

- Bug: [2056588](https://bugzilla.mozilla.org/show_bug.cgi?id=2056588)
- Revision: [D313304](https://phabricator.services.mozilla.com/D313304)
- Committed on: 2026-07-29

### fix nova moz-toggle hover/active styles

- Bug: [2050348](https://bugzilla.mozilla.org/show_bug.cgi?id=2050348)
- Revision: [D313313](https://phabricator.services.mozilla.com/D313313)
- Committed on: 2026-07-28

### Revert focus outline offset for inputs

- Bug: [2058146](https://bugzilla.mozilla.org/show_bug.cgi?id=2058146)
- Revision: [D314353](https://phabricator.services.mozilla.com/D314353)
- Committed on: 2026-07-28

### Turn .browserContainer into a CSS grid

This makes the element layout more explicit and easier to work with.
As the DevTools splitter is turned into a grid area resizer, we need to handle
the DevTools frame max size so it doesn't grow bigger than its grid "cell".

When the toolbox is docked to the side, it doesn't change much to what we
had before: the max width is contrained by the browser container width, so
we keep the resize observer on it, and update the max width (alongside the
splitter attributes aria-value(min|max)).

When the toolbox is docked to the bottom, now we need to account for the possible
items that will be displayed and taking some vertical space:
- the notifications (in split view)
- the RDM toolbar
- the "Find in page" toolbar

So here, we need to know when the browser container size is updated (e.g. when
the browser, or the split view, or one of the sidebar are resized), but also
when we get additional items in the browser container.
Sadly we can't just use a MutationObserver on top of the ResizeObserver: for some
of those items they don't actually have their final height when they're added
into the DOM, which makes it tricky to reason about the available space.
So we're taking another approach and detect when the browser container grid lines
sized are updated. We're using a reflow observer and a debounced method to react
when reflow occurs, and then compute some string representation of the grid lines
height using `getGridFragments`.

- Bug: [2049244](https://bugzilla.mozilla.org/show_bug.cgi?id=2049244)
- Revision: [D311100](https://phabricator.services.mozilla.com/D311100)
- Committed on: 2026-07-28

### Update moz-input styles for type search

- Bug: [2041099](https://bugzilla.mozilla.org/show_bug.cgi?id=2041099)
- Revision: [D313039](https://phabricator.services.mozilla.com/D313039)
- Committed on: 2026-07-27

### Only show the theme-picker native-theme checkbox on Linux

The native-theme option only applies on Linux. A showNativeThemeOption
property controls its visibility, set from AppConstants.platform.
about:editprofile is unprivileged content, so the ThemePickerParent
actor computes the visibility and sends it in the initial-state payload.

- Bug: [2055941](https://bugzilla.mozilla.org/show_bug.cgi?id=2055941)
- Revision: [D313594](https://phabricator.services.mozilla.com/D313594)
- Committed on: 2026-07-24

### improve contrast ratio for moz-toggle in light mode

- Bug: [2031429](https://bugzilla.mozilla.org/show_bug.cgi?id=2031429)
- Revision: [D312489](https://phabricator.services.mozilla.com/D312489)
- Committed on: 2026-07-24

### Implement themes picker component in about:welcome

Adds a theme-picker content tile type to about:welcome that implements the shared theme-picker component, and adds a screen to about:welcome's default screens that uses that content tile type.

Known issues (unrelated to this implementation): [The linux default theme checkbox is always present](https://bugzilla.mozilla.org/show_bug.cgi?id=2055941), and [themes reflected when "device" is selected do not represent the actual device theme](https://bugzilla.mozilla.org/show_bug.cgi?id=2056349)

https://www.figma.com/design/MPYRmdy1F5sLL0cyhkmAAs/NPO-Experiments-2026?node-id=2343-14447&t=Q4jEbgAjyUf9Esjn-0

- Bug: [2055090](https://bugzilla.mozilla.org/show_bug.cgi?id=2055090)
- Revision: [D313125](https://phabricator.services.mozilla.com/D313125)
- Committed on: 2026-07-24

### Apply proper Nova styling to moz-select's selected option

- Bug: [2056264](https://bugzilla.mozilla.org/show_bug.cgi?id=2056264)
- Revision: [D313968](https://phabricator.services.mozilla.com/D313968)
- Committed on: 2026-07-24

### add tests for about:editprofile theme picker integration

- Bug: [2049716](https://bugzilla.mozilla.org/show_bug.cgi?id=2049716)
- Revision: [D312568](https://phabricator.services.mozilla.com/D312568)
- Committed on: 2026-07-23

### Remove version 151 panel-list.js train-hop compatibility shim

panel-list.js existed only to keep `panel-list` importable for train-hopping
newtab until panel-list.mjs reached the Release channel. Firefox 151 has long
since hit Release, so we can remove the shim and repoint all consumers at
panel-list.mjs.

- Bug: [2055944](https://bugzilla.mozilla.org/show_bug.cgi?id=2055944)
- Revision: [D312811](https://phabricator.services.mozilla.com/D312811)
- Committed on: 2026-07-23

### integrate theme-picker into about:editprofile

- Bug: [2049716](https://bugzilla.mozilla.org/show_bug.cgi?id=2049716)
- Revision: [D312556](https://phabricator.services.mozilla.com/D312556)
- Committed on: 2026-07-23

### add JSWindowActor pair for theme-picker

- Bug: [2050531](https://bugzilla.mozilla.org/show_bug.cgi?id=2050531)
- Revision: [D312555](https://phabricator.services.mozilla.com/D312555)
- Committed on: 2026-07-23

### Update moz-button split for Nova

- Bug: [2045841](https://bugzilla.mozilla.org/show_bug.cgi?id=2045841)
- Revision: [D309695](https://phabricator.services.mozilla.com/D309695)
- Committed on: 2026-07-22

### Part 1: Sync Figma Nova design tokens

Adds popup tokens, fixes for tokens that are now in Figma.

We're adding some dialog-specific tokens here so we had to change some tokens around in Figma. Running the import script to make sure everything is up to date to ensure the changes will be clearer later in the stack.

This integrates hjones' changes from https://phabricator.services.mozilla.com/D310150

- Bug: [2054953](https://bugzilla.mozilla.org/show_bug.cgi?id=2054953)
- Revision: [D312193](https://phabricator.services.mozilla.com/D312193)
- Committed on: 2026-07-21

### Updates for Add/Edit Bookmarks panel for Nova

- Bug: [2030724](https://bugzilla.mozilla.org/show_bug.cgi?id=2030724)
- Revision: [D312779](https://phabricator.services.mozilla.com/D312779)
- Committed on: 2026-07-21

### Add hero/cover image use case to moz-card

- Bug: [1873936](https://bugzilla.mozilla.org/show_bug.cgi?id=1873936)
- Revision: [D310177](https://phabricator.services.mozilla.com/D310177)
- Committed on: 2026-07-21

### Use moz-visual-picker-item title as the accessible description

A moz-visual-picker-item's title (tooltip) was set on the host element, so it
became the host's accessible name instead of describing the role-bearing element
the user interacts with.

Map the title onto the role element via mapped-property support, as moz-button
does. It becomes the accessible description for a named item, or the accessible
name for an image-only item. A present description (aria-describedby) takes
precedence over the title.

- Bug: [2050176](https://bugzilla.mozilla.org/show_bug.cgi?id=2050176)
- Revision: [D312821](https://phabricator.services.mozilla.com/D312821)
- Committed on: 2026-07-20

### Distinguish moz-visual-picker-item description from its accessible name

A moz-visual-picker-item with a label and a description exposed a run-on
accessible name (e.g. "Horizontal tabs Tabs at the top"). Its role element had no
explicit name, so the name fell back to the whole text subtree.

Add ids to the label and description and reference them from the role element via
aria-labelledby and aria-describedby. The label becomes the accessible name and
the description the accessible description.

Add computed accessible name and description assertions to the test, and wire in
the accessibility test helpers (common.js, name.js) as support-files.

- Bug: [2050153](https://bugzilla.mozilla.org/show_bug.cgi?id=2050153)
- Revision: [D312820](https://phabricator.services.mozilla.com/D312820)
- Committed on: 2026-07-20

### Fix hover focused autocomplete entries remaining focused after mouse leaves panel

Clear pointer selected autocomplete selections on `mouseout` when pointer leaves the richlistbox and clean up the now redundant `[pointerselected]` rule.

- Bug: [2052003](https://bugzilla.mozilla.org/show_bug.cgi?id=2052003)
- Revision: [D312334](https://phabricator.services.mozilla.com/D312334)
- Committed on: 2026-07-20

### Fix two panel-list submenu defects on keyboard open: dismissal on page scroll and off-screen opening

Opening a submenu by keyboard on a sideways-scrolling page had two
defects. First, the panel-item arrow key handler did not call
preventDefault, so the arrow key scrolled the page. The scroll-hide
listener then dismissed the menu. Second, setSubmenuAlign() measured the
submenu's width before layout. The value read as 0, so the overflow
check chose the wrong side and opened it off-screen.

Call preventDefault in the submenu open and close key branches, matching
ArrowDown, ArrowUp and Tab. Defer the measurement with
requestAnimationFrame plus setTimeout, as setAlign() does, so the width
is known before the side is chosen.

Add regression tests verifying that a submenu wider than the room to its
right opens where it fits, and that opening via keyboard does not scroll
the page.

- Bug: [2050478](https://bugzilla.mozilla.org/show_bug.cgi?id=2050478)
- Revision: [D309661](https://phabricator.services.mozilla.com/D309661)
- Committed on: 2026-07-20

### Remove image text recognition shadow DOM code

This never shipped, and is only testable on macOS. Nobody seems actively
working on this so we should probably delete it.

We can always rescue from git history if needed.

- Bug: [2056207](https://bugzilla.mozilla.org/show_bug.cgi?id=2056207)
- Revision: [D312977](https://phabricator.services.mozilla.com/D312977)
- Committed on: 2026-07-20

### Keep vertical picker item labels start-aligned when a description is present

The rule that keeps vertical moz-visual-picker-item labels/descriptions start-aligned was
written as `&:not([labelposition="outside"]) .text-content...` inside the
`:host([orientation="vertical"])` block, expanding to `:host([orientation="vertical"]):not([labelposition="outside"]) ...`.

Here's the kicker - the shadow host is _featureless_, so it is only matched by the
`:host()`-form selector; the trailing `:not([labelposition="outside"])` compound
_fails to match the host and the whole rule never applies_. As a result the later
`.picker-item .text-content:has(.label, .description) { text-align: center; }`
rule wins and vertical items with a description have their label + description
centered instead of start-aligned.

So we fix this by intentionally unnesting, and moving the `:not()` inside an
explicit `:host()` selector for orientation="vertical".

Along with the automated test, I verified this visually with Storybook.

- Bug: [2055343](https://bugzilla.mozilla.org/show_bug.cgi?id=2055343)
- Revision: [D312582](https://phabricator.services.mozilla.com/D312582)
- Committed on: 2026-07-17

### Radio not visibly checked in Nova when forced colors enabled

- Bug: [2049630](https://bugzilla.mozilla.org/show_bug.cgi?id=2049630)
- Revision: [D311139](https://phabricator.services.mozilla.com/D311139)
- Committed on: 2026-07-17

### Switch theme picker to listbox selection

- Bug: [2053816](https://bugzilla.mozilla.org/show_bug.cgi?id=2053816)
- Revision: [D312111](https://phabricator.services.mozilla.com/D312111)
- Committed on: 2026-07-17

### Fix shared MozElement, MatchPattern and NetUtil typings

- Bug: [2050124](https://bugzilla.mozilla.org/show_bug.cgi?id=2050124)
- Revision: [D308691](https://phabricator.services.mozilla.com/D308691)
- Committed on: 2026-07-15

### update panel-list and panel-item to match menu spec

- Bug: [1826841](https://bugzilla.mozilla.org/show_bug.cgi?id=1826841)
- Revision: [D308146](https://phabricator.services.mozilla.com/D308146)
- Committed on: 2026-07-14

### Store fluent and mapped properties per-class in MozLitElement

createProperty pushed onto the fluentProperties and mappedAttributes arrays
in place, but reads them through the prototype chain. So a subclass adding a
property mutated the array it inherited from an ancestor, leaking its
attributes into that ancestor and every sibling. For instance
moz-input-text's fluent "placeholder" leaked into moz-select. Copy the
inherited array before pushing so each class gets its own.

- Bug: [2054114](https://bugzilla.mozilla.org/show_bug.cgi?id=2054114)
- Revision: [D311568](https://phabricator.services.mozilla.com/D311568)
- Committed on: 2026-07-13

### Part 2: add showInCompactLayout theme filtering to ThemesList module

- Bug: [2053201](https://bugzilla.mozilla.org/show_bug.cgi?id=2053201)
- Revision: [D311400](https://phabricator.services.mozilla.com/D311400)
- Committed on: 2026-07-13

### add support for hiding labels in theme picker

- Bug: [2053461](https://bugzilla.mozilla.org/show_bug.cgi?id=2053461)
- Revision: [D311167](https://phabricator.services.mozilla.com/D311167)
- Committed on: 2026-07-13

### add support moving picker labels outside the focusable area

- Bug: [2050522](https://bugzilla.mozilla.org/show_bug.cgi?id=2050522)
- Revision: [D311166](https://phabricator.services.mozilla.com/D311166)
- Committed on: 2026-07-13

### Implement a compact mode for theme-picker

- Bug: [2053201](https://bugzilla.mozilla.org/show_bug.cgi?id=2053201)
- Revision: [D310873](https://phabricator.services.mozilla.com/D310873)
- Committed on: 2026-07-13

### Support installing themes with theme-picker direct AddonManager access

- Bug: [2050529](https://bugzilla.mozilla.org/show_bug.cgi?id=2050529)
- Revision: [D310452](https://phabricator.services.mozilla.com/D310452)
- Committed on: 2026-07-13

### Preview autocomplete fields on autocomplete row hover

- Bug: [2052146](https://bugzilla.mozilla.org/show_bug.cgi?id=2052146)
- Revision: [D310386](https://phabricator.services.mozilla.com/D310386)
- Committed on: 2026-07-10

### Set outline style explicitly for :focus-visible in panel-item

- Bug: [2050846](https://bugzilla.mozilla.org/show_bug.cgi?id=2050846)
- Revision: [D311469](https://phabricator.services.mozilla.com/D311469)
- Committed on: 2026-07-10

### Add events for tab interactions

We send both events (which can be throttled if the rate is too high) and counters for raw numbers.

- Bug: [2039847](https://bugzilla.mozilla.org/show_bug.cgi?id=2039847)
- Revision: [D300743](https://phabricator.services.mozilla.com/D300743)
- Committed on: 2026-07-09

### add a token for badge font-weight

- Bug: [2053185](https://bugzilla.mozilla.org/show_bug.cgi?id=2053185)
- Revision: [D311394](https://phabricator.services.mozilla.com/D311394)
- Committed on: 2026-07-09

### Allow moz-page-nav collapsing to be disabled

- Bug: [2050907](https://bugzilla.mozilla.org/show_bug.cgi?id=2050907)
- Revision: [D309137](https://phabricator.services.mozilla.com/D309137)
- Committed on: 2026-07-09

### Convert urlbar result menu to use list-panel

- Bug: [2039292](https://bugzilla.mozilla.org/show_bug.cgi?id=2039292)
- Revision: [D304041](https://phabricator.services.mozilla.com/D304041)
- Committed on: 2026-07-08

### moz-card style update

- Bug: [2027876](https://bugzilla.mozilla.org/show_bug.cgi?id=2027876)
- Revision: [D307646](https://phabricator.services.mozilla.com/D307646)
- Committed on: 2026-07-07

### Add about:settings UI for choosing a custom browser icon

Adds the Browser icon entry under Appearance and its picker sub-pane (Basic and
Bonus sets), gated behind browser.shell.customIcon.enabled, which is disabled
by default while the feature is in development.

- Bug: [2049877](https://bugzilla.mozilla.org/show_bug.cgi?id=2049877)
- Revision: [D308651](https://phabricator.services.mozilla.com/D308651)
- Committed on: 2026-07-07

### Migrate various modules to moz-src Part 2

- Bug: [2052740](https://bugzilla.mozilla.org/show_bug.cgi?id=2052740)
- Revision: [D310534](https://phabricator.services.mozilla.com/D310534)
- Committed on: 2026-07-07

### Part 1: Reflect muted content attribute changes in the native media controls

Notify the controls widget through the existing user-agent widget change
channel when the muted content attribute changes the effective muted state,
matching what the controls attribute already does, and have the widget repaint
the volume controls on that change. This keeps the mute button in sync without
introducing any web-observable volumechange.

The native media controls previously refreshed the mute button only in response
to the volumechange event. Changing the muted content attribute while the muted
state is still its default updates the element's effective muted state, but the
spec does not fire volumechange for a content-attribute change, so the mute
button became stale when script toggled the attribute.

- Bug: [2051326](https://bugzilla.mozilla.org/show_bug.cgi?id=2051326)
- Revision: [D309468](https://phabricator.services.mozilla.com/D309468)
- Committed on: 2026-07-07

### Convert toolkit/**/docs RST to Markdown

- Bug: [2038819](https://bugzilla.mozilla.org/show_bug.cgi?id=2038819)
- Revision: [D304232](https://phabricator.services.mozilla.com/D304232)
- Committed on: 2026-07-04

### Add a vertical visual picker configuration

- Bug: [2049452](https://bugzilla.mozilla.org/show_bug.cgi?id=2049452)
- Revision: [D308091](https://phabricator.services.mozilla.com/D308091)
- Committed on: 2026-07-03

### Convert `selected` attribute to be a standard boolean attribute

- Bug: [1849907](https://bugzilla.mozilla.org/show_bug.cgi?id=1849907)
- Revision: [D186734](https://phabricator.services.mozilla.com/D186734)
- Committed on: 2026-07-03

### Basic theme picker UI

- Bug: [2050524](https://bugzilla.mozilla.org/show_bug.cgi?id=2050524)
- Revision: [D309720](https://phabricator.services.mozilla.com/D309720)
- Committed on: 2026-07-03

### Support muted variant of moz-button

- Bug: [2029183](https://bugzilla.mozilla.org/show_bug.cgi?id=2029183)
- Revision: [D292942](https://phabricator.services.mozilla.com/D292942)
- Committed on: 2026-07-02

### Fix credit card update doorhanger displaying dropdown arrow without having additional actions

Add `dropmarkerhidden` to `observedAttributes` so callback runs again and the button type tracks the secondary-action count on every show

- Bug: [2049712](https://bugzilla.mozilla.org/show_bug.cgi?id=2049712)
- Revision: [D309429](https://phabricator.services.mozilla.com/D309429)
- Committed on: 2026-07-02

### info-bar style update

- Bug: [2027919](https://bugzilla.mozilla.org/show_bug.cgi?id=2027919)
- Revision: [D305373](https://phabricator.services.mozilla.com/D305373)
- Committed on: 2026-07-01

### make helper function to create ContentAnalysisRequest

When I changed nsIContentAnalysisRequest to have a getPrintData method,
I had to chase down all the places where we defined ContentAnalysisRequest-like
structures in JavaScript (because accessing an undefined field in Javascript
just returns undefined, but calling an undefined method is an error). This
centralizes the creation of these fake objects with
ContentAnalysisUtils.createContentAnalysisRequest()

It also revealed that the drop code in browser-custom-element.mjs was
setting a `uri` member of the request which should have been `url` instead.
Part 5 adds tests for this which we somehow missed :-(

- Bug: [2050473](https://bugzilla.mozilla.org/show_bug.cgi?id=2050473)
- Revision: [D308897](https://phabricator.services.mozilla.com/D308897)
- Committed on: 2026-06-30

### Update autocomplete row item focus indicator to reflect pointer selection

- Bug: [2050508](https://bugzilla.mozilla.org/show_bug.cgi?id=2050508)
- Revision: [D309105](https://phabricator.services.mozilla.com/D309105)
- Committed on: 2026-06-30

### Make it so that moz-segmeneted-control-items grow to fit the width of the moz-segmented-control

- Bug: [2050121](https://bugzilla.mozilla.org/show_bug.cgi?id=2050121)
- Revision: [D309631](https://phabricator.services.mozilla.com/D309631)
- Committed on: 2026-06-30

### Handle elements in reorderable moz-box-groups are missing HCM styles

- Bug: [2024035](https://bugzilla.mozilla.org/show_bug.cgi?id=2024035)
- Revision: [D307445](https://phabricator.services.mozilla.com/D307445)
- Committed on: 2026-06-30

### Add Nova styling for address and payment edit dialogs

Figma spec: [[ https://www.figma.com/design/IXJIBTXR4C7qj8bDp2dtRf/Credential-Management-UX-Specifications?node-id=28-6418&m=dev | https://www.figma.com/design/IXJIBTXR4C7qj8bDp2dtRf/Credential-Management-UX-Specifications?node-id=28-6418&m=dev ]]

- Bug: [2042206](https://bugzilla.mozilla.org/show_bug.cgi?id=2042206)
- Revision: [D302404](https://phabricator.services.mozilla.com/D302404)
- Committed on: 2026-06-29

### Part 3: Remove AudioPlaybackParent/Child IPC path

With the tab sound indicator now driven by the MediaController onaudiblechange
event, the AudioPlaybackParent/Child path that delivered the
DOMAudioPlaybackStarted/Stopped events is redundant. Removing it eliminates
duplicate IPC traffic and centralises audibility reporting in a single place.

- Bug: [1962876](https://bugzilla.mozilla.org/show_bug.cgi?id=1962876)
- Revision: [D291667](https://phabricator.services.mozilla.com/D291667)
- Committed on: 2026-06-29

### Part 2: Let browser control tab mute via MediaController

Route the browser tab mute through the parent-process MediaController so the tab
mute state lives in one place instead of a separate browser-level flag.

- Bug: [1962876](https://bugzilla.mozilla.org/show_bug.cgi?id=1962876)
- Revision: [D291668](https://phabricator.services.mozilla.com/D291668)
- Committed on: 2026-06-29

### update output from `mach buildtokens`

- Bug: [2050610](https://bugzilla.mozilla.org/show_bug.cgi?id=2050610)
- Revision: [D308848](https://phabricator.services.mozilla.com/D308848)
- Committed on: 2026-06-27

### moz-select style updates

- Bug: [2027916](https://bugzilla.mozilla.org/show_bug.cgi?id=2027916)
- Revision: [D304991](https://phabricator.services.mozilla.com/D304991)
- Committed on: 2026-06-26

### Update tests for logins,addresses,and payments autocomplete items

Depends on D307688

- Bug: [2023223](https://bugzilla.mozilla.org/show_bug.cgi?id=2023223)
- Revision: [D287748](https://phabricator.services.mozilla.com/D287748)
- Committed on: 2026-06-26

### P3. Make ImportableLoginsAutocomplete item compatible with autocomplete-row-item

Depends on D287747

- Bug: [2023223](https://bugzilla.mozilla.org/show_bug.cgi?id=2023223)
- Revision: [D307148](https://phabricator.services.mozilla.com/D307148)
- Committed on: 2026-06-26

### P2. Add secondary action schema for autocomplete row items

Depends on D287746

- Bug: [2023223](https://bugzilla.mozilla.org/show_bug.cgi?id=2023223)
- Revision: [D287747](https://phabricator.services.mozilla.com/D287747)
- Committed on: 2026-06-26

### P1. Replace richlist autocomplete items for logins,passwords,addresses, and form history

- Bug: [2023223](https://bugzilla.mozilla.org/show_bug.cgi?id=2023223)
- Revision: [D287746](https://phabricator.services.mozilla.com/D287746)
- Committed on: 2026-06-26

### Close panel-list when a moz-box-group scroll-container scrolls

- Bug: [2032719](https://bugzilla.mozilla.org/show_bug.cgi?id=2032719)
- Revision: [D308356](https://phabricator.services.mozilla.com/D308356)
- Committed on: 2026-06-26

### Avoid Error: can't access property "focus", defaultButton is undefined when the dialog doesn't have a default

- Bug: [2050420](https://bugzilla.mozilla.org/show_bug.cgi?id=2050420)
- Revision: [D308779](https://phabricator.services.mozilla.com/D308779)
- Committed on: 2026-06-25

### Add Back button to preferences search results header to restore keyboard navigation

When searching in about:preferences, paneSearchResults is a virtual
category with no matching moz-page-nav-button. Because the nav is
declared `allownoselection="true"`, every button gets `tabindex=-1` when
that view is active, leaving no keyboard tab stop into the category
list.

Adds a standalone ghost moz-button "Back" affordance as the first child
of `#header-searchResults`. The header is always visible when a query is
active, so the button covers both the results and no-results cases.
Activating it clears the query and calls `history.back()`, which reuses
the previous pane's history entry so that `FocusHistory` can restore
focus to the search input. This results in the previous category pane
being restored when using the "Back" affordance.

- Bug: [2040000](https://bugzilla.mozilla.org/show_bug.cgi?id=2040000)
- Revision: [D306883](https://phabricator.services.mozilla.com/D306883)
- Committed on: 2026-06-25

### Implement a segmented control component

- Bug: [2043708](https://bugzilla.mozilla.org/show_bug.cgi?id=2043708)
- Revision: [D307011](https://phabricator.services.mozilla.com/D307011)
- Committed on: 2026-06-24

### Await l10n translation before setting alert role on infobar notifications

- Bug: [2030652](https://bugzilla.mozilla.org/show_bug.cgi?id=2030652)
- Revision: [D304830](https://phabricator.services.mozilla.com/D304830)
- Committed on: 2026-06-24

### Evolve border radius scale

- Bug: [2044205](https://bugzilla.mozilla.org/show_bug.cgi?id=2044205)
- Revision: [D303952](https://phabricator.services.mozilla.com/D303952)
- Committed on: 2026-06-23

### moz-button style updates

- Bug: [2027874](https://bugzilla.mozilla.org/show_bug.cgi?id=2027874)
- Revision: [D303823](https://phabricator.services.mozilla.com/D303823)
- Committed on: 2026-06-23

### Ensure CTRL+SHIFT+up/down reorders items correctly in moz-reorderable-lists

Bug 2038148 fixed a moz-box-group item reordering bug. It handled item reordering via the mouse but missed the keyboard reordering case. This patch covers the keyboard reordering case.

Note that in several places I've switched to working with engine ids vs. engine names. In the search service code, we are making a concerted effort to prefer engine ids to engine names, as engine ids are the more robust property to work with.

- Bug: [2047491](https://bugzilla.mozilla.org/show_bug.cgi?id=2047491)
- Revision: [D306819](https://phabricator.services.mozilla.com/D306819)
- Committed on: 2026-06-23

### Part 1: Ensure brand overrides browser-theme design tokens

- Bug: [2045752](https://bugzilla.mozilla.org/show_bug.cgi?id=2045752)
- Revision: [D305457](https://phabricator.services.mozilla.com/D305457)
- Committed on: 2026-06-18

### Provide a way to exclude the <article> nested in <moz-card> from the a11y tree

- Bug: [1980483](https://bugzilla.mozilla.org/show_bug.cgi?id=1980483)
- Revision: [D307386](https://phabricator.services.mozilla.com/D307386)
- Committed on: 2026-06-18

### moz-radio-group styling update

- Bug: [2027921](https://bugzilla.mozilla.org/show_bug.cgi?id=2027921)
- Revision: [D305992](https://phabricator.services.mozilla.com/D305992)
- Committed on: 2026-06-18

### `moz-badge` style update

- Bug: [2027920](https://bugzilla.mozilla.org/show_bug.cgi?id=2027920)
- Revision: [D305936](https://phabricator.services.mozilla.com/D305936)
- Committed on: 2026-06-17

### moz-page-nav updated styling

- Bug: [2027912](https://bugzilla.mozilla.org/show_bug.cgi?id=2027912)
- Revision: [D304568](https://phabricator.services.mozilla.com/D304568)
- Committed on: 2026-06-16

### Fix time picker button visible on disabled fields

Adjusts the order of CSS rules so that the time picker button is correctly hidden when the input is disabled.

- Bug: [2047355](https://bugzilla.mozilla.org/show_bug.cgi?id=2047355)
- Revision: [D306587](https://phabricator.services.mozilla.com/D306587)
- Committed on: 2026-06-16

### Support seconds and milliseconds in the time picker

`<input type="time">` supports seconds and milliseconds and will show fields for them depending on the step and step base. This patch extends the time picker UI to support them as well.

- Bug: [2047046](https://bugzilla.mozilla.org/show_bug.cgi?id=2047046)
- Revision: [D306341](https://phabricator.services.mozilla.com/D306341)
- Committed on: 2026-06-15

### Add localization support for time input picker

Updates the time input picker to add time components in the correct order and with the correct display strings for the current locale.

- Bug: [1301302](https://bugzilla.mozilla.org/show_bug.cgi?id=1301302)
- Revision: [D302676](https://phabricator.services.mozilla.com/D302676)
- Committed on: 2026-06-15

### Fix date/time picker spinner alignment with last item selected

The pre-exisiting margin of the last picker item was ignored when its new margin was calculated, which caused the item to appear misaligned.

- Bug: [2042277](https://bugzilla.mozilla.org/show_bug.cgi?id=2042277)
- Revision: [D302434](https://phabricator.services.mozilla.com/D302434)
- Committed on: 2026-06-15

### Nova styles for application menu

- switched to moz-button for sign in
- the "zap" gradient under the account menu item is different
- new colored box with new styling for update message and the "switching to a new device" menu item under "Help"

You can see these changes by visiting the application menu, and navigating to Help for the last point

- Bug: [2023763](https://bugzilla.mozilla.org/show_bug.cgi?id=2023763)
- Revision: [D303488](https://phabricator.services.mozilla.com/D303488)
- Committed on: 2026-06-15

### Size the autofill autocomplete panel to its content with a 250px minimum

- Bug: [2045828](https://bugzilla.mozilla.org/show_bug.cgi?id=2045828)
- Revision: [D305256](https://phabricator.services.mozilla.com/D305256)
- Committed on: 2026-06-14

### Rename --color-gray-05 to --color-gray-0

- Bug: [2008877](https://bugzilla.mozilla.org/show_bug.cgi?id=2008877)
- Revision: [D279809](https://phabricator.services.mozilla.com/D279809)
- Committed on: 2026-06-12

### `moz-toggle` style update

- Bug: [2027917](https://bugzilla.mozilla.org/show_bug.cgi?id=2027917)
- Revision: [D305001](https://phabricator.services.mozilla.com/D305001)
- Committed on: 2026-06-12

### Make moz-promo honor the hidden attribute

moz-promo sets `display: flex` on :host, which overrides the default
[hidden] handling, so setting the `hidden` attribute or property on a
moz-promo had no effect. Add an explicit :host([hidden]) rule so
consumers can hide it.

- Bug: [2034982](https://bugzilla.mozilla.org/show_bug.cgi?id=2034982)
- Revision: [D303419](https://phabricator.services.mozilla.com/D303419)
- Committed on: 2026-06-12

### When opening time picker with invalid value, select lowest valid value instead of first item

Currently, when the time picker is opened, and the current value is invalid, there is logic to instead select the first item in the picker. However, this does not consider the min value, meaning another potentially invalid time is being selected anyway. Selecting the minimum valid value instead provides a better experience, and setting it in `timeKeeper` instead avoids surprise scrolling animations when component state does not match `timeKeeper` state.

- Bug: [2043881](https://bugzilla.mozilla.org/show_bug.cgi?id=2043881)
- Revision: [D303643](https://phabricator.services.mozilla.com/D303643)
- Committed on: 2026-06-11

### Add Nova styling for password doorhanger

- Bug: [2034256](https://bugzilla.mozilla.org/show_bug.cgi?id=2034256)
- Revision: [D296008](https://phabricator.services.mozilla.com/D296008)
- Committed on: 2026-06-11

### Part 2: Build design tokens

- Bug: [2046097](https://bugzilla.mozilla.org/show_bug.cgi?id=2046097)
- Revision: [D305672](https://phabricator.services.mozilla.com/D305672)
- Committed on: 2026-06-10

### Part 1: Import all UI Widgets Nova design tokens from Figma

Previously we just had a list of a few files to import, recursively
search for files rather than only looking at some widgets.

Also adds some debug messages when exceptions occur building the tokens.

moz-message-bar lost its Nova overrides since they weren't in Figma. Fix
those tokens too.

- Bug: [2046097](https://bugzilla.mozilla.org/show_bug.cgi?id=2046097)
- Revision: [D305671](https://phabricator.services.mozilla.com/D305671)
- Committed on: 2026-06-10

### Container Settings UI - part 2 - the panel

- Bug: [2043735](https://bugzilla.mozilla.org/show_bug.cgi?id=2043735)
- Revision: [D303493](https://phabricator.services.mozilla.com/D303493)
- Committed on: 2026-06-10

### Fix date/time picker spinner selection indication issues

There were a few cases where the selection indication on spinners was not shown: when the first item should have been selected, when jumping during infinite scroll, and when a scroll event was received without an actual scroll occurring.

- Bug: [1802205](https://bugzilla.mozilla.org/show_bug.cgi?id=1802205)
- Revision: [D302438](https://phabricator.services.mozilla.com/D302438)
- Committed on: 2026-06-09

### Fix ordering of datetime edit fields in RTL builds

Apply the same directionality to all edit fields in RTL builds so that they do not get jumbled.

- Bug: [1804663](https://bugzilla.mozilla.org/show_bug.cgi?id=1804663)
- Revision: [D303634](https://phabricator.services.mozilla.com/D303634)
- Committed on: 2026-06-09

### `moz-input-color` style update

- Bug: [2027908](https://bugzilla.mozilla.org/show_bug.cgi?id=2027908)
- Revision: [D304355](https://phabricator.services.mozilla.com/D304355)
- Committed on: 2026-06-08

### Fix time picker for datetime-local inputs with min/max attributes

Before time pickers were added to datetime-local input pickers, they never had to deal with a min or max value with a date component. However, now the time picker can have different valid time ranges depending on the selected date. This patch adds date awareness to TimeKeeper so that the ranges can be properly enabled/disabled based on the selected date.

- Bug: [1990226](https://bugzilla.mozilla.org/show_bug.cgi?id=1990226)
- Revision: [D302398](https://phabricator.services.mozilla.com/D302398)
- Committed on: 2026-06-08

### Move browser-color token overrides into design token layers

- Move browser chrome theme variables from unlayered browser-colors into design tokens
- Reorder the token layer stack so tokens-foundation-nova wins over tokens-browser-theme
- Add support for nativeTheme key on platform/brand surfaces in token json configurations
- Rename browser-color input tokens to consolidate with existing tokens for consistency:
  - --input-color → --input-text-color
  - --input-bgcolor → --input-text-background-color

- Bug: [2030722](https://bugzilla.mozilla.org/show_bug.cgi?id=2030722)
- Revision: [D298379](https://phabricator.services.mozilla.com/D298379)
- Committed on: 2026-06-05

### Handle time ranges that cross midnight in time picker for <input type="time">

For `<input type="time">`, the min can be set to greater than the max to create a valid time range that crosses midnight. While the input itself handles this correctly already, the time picker did not, which this patch fixes.

- Bug: [2043938](https://bugzilla.mozilla.org/show_bug.cgi?id=2043938)
- Revision: [D303670](https://phabricator.services.mozilla.com/D303670)
- Committed on: 2026-06-04

### Fix icon alignment in infobar

- Bug: [2044600](https://bugzilla.mozilla.org/show_bug.cgi?id=2044600)
- Revision: [D304486](https://phabricator.services.mozilla.com/D304486)
- Committed on: 2026-06-03

### Nova toolbar visual updates

- updates toolbox back ground to have a gradient on system, light and dark themes
- adds separator to bookmarks bar

- Bug: [2027859](https://bugzilla.mozilla.org/show_bug.cgi?id=2027859)
- Revision: [D302057](https://phabricator.services.mozilla.com/D302057)
- Committed on: 2026-06-03

### Replace popupnotification button.footer-button with moz-button

- Bug: [2024692](https://bugzilla.mozilla.org/show_bug.cgi?id=2024692)
- Revision: [D288732](https://phabricator.services.mozilla.com/D288732)
- Committed on: 2026-06-03

### Add picker button to <input type="time"> fields when time picker enabled

Extends the calendar picker button to also support a time picker button. This restores keyboard access to time input fields when the picker is enabled.

I reused the history icon here, as I didn't see an existing purpose-built icon.

- Bug: [1812669](https://bugzilla.mozilla.org/show_bug.cgi?id=1812669)
- Revision: [D303644](https://phabricator.services.mozilla.com/D303644)
- Committed on: 2026-06-03

### Avoid :has in moz-checkbox.css

- Bug: [2044074](https://bugzilla.mozilla.org/show_bug.cgi?id=2044074)
- Revision: [D303805](https://phabricator.services.mozilla.com/D303805)
- Committed on: 2026-06-02

### Build Nova override design tokens by default

- Bug: [2041736](https://bugzilla.mozilla.org/show_bug.cgi?id=2041736)
- Revision: [D302103](https://phabricator.services.mozilla.com/D302103)
- Committed on: 2026-06-02

### Embedded Infobar links should inherit global styles

Patch gates removal of the zap gradient behind the nova pref and resolves embedded infobar links not inheriting global styles.

{F71478343}

{F71478342}

- Bug: [2043317](https://bugzilla.mozilla.org/show_bug.cgi?id=2043317)
- Revision: [D303099](https://phabricator.services.mozilla.com/D303099)
- Committed on: 2026-06-01

### Fix incorrect drag index for custom homepage urls, search and languages

- Bug: [2038148](https://bugzilla.mozilla.org/show_bug.cgi?id=2038148)
- Revision: [D299904](https://phabricator.services.mozilla.com/D299904)
- Committed on: 2026-06-01

### moz-checkbox style updates

- Bug: [2027889](https://bugzilla.mozilla.org/show_bug.cgi?id=2027889)
- Revision: [D301099](https://phabricator.services.mozilla.com/D301099)
- Committed on: 2026-06-01

### Make it possible to change role of moz-message-bar

- Bug: [2016075](https://bugzilla.mozilla.org/show_bug.cgi?id=2016075)
- Revision: [D301873](https://phabricator.services.mozilla.com/D301873)
- Committed on: 2026-05-29

### fix unscrollable dead space at the top of about:preferences

- Bug: [2034924](https://bugzilla.mozilla.org/show_bug.cgi?id=2034924)
- Revision: [D303100](https://phabricator.services.mozilla.com/D303100)
- Committed on: 2026-05-29

### Update Code Connect for latest Nova Figma

- Bug: [2043251](https://bugzilla.mozilla.org/show_bug.cgi?id=2043251)
- Revision: [D303058](https://phabricator.services.mozilla.com/D303058)
- Committed on: 2026-05-29

### Ensure that splitter always goes immediately after the first split view panel

Since `resizebefore` requires the splitter to go immediately after the panel being resized, it is possible for the splitter to lose contact once non-contiguous tabs go into a split view.

- Bug: [2036477](https://bugzilla.mozilla.org/show_bug.cgi?id=2036477)
- Revision: [D302062](https://phabricator.services.mozilla.com/D302062)
- Committed on: 2026-05-29

### Control+shift+up/down keboard shortcut doesn't work with NVDA for reorderable moz-box-group elements

- Bug: [2023928](https://bugzilla.mozilla.org/show_bug.cgi?id=2023928)
- Revision: [D302191](https://phabricator.services.mozilla.com/D302191)
- Committed on: 2026-05-28

### Support arrow-controlled components in moz-box-group

- Bug: [2001218](https://bugzilla.mozilla.org/show_bug.cgi?id=2001218)
- Revision: [D302190](https://phabricator.services.mozilla.com/D302190)
- Committed on: 2026-05-28

### Keyboard support for moz-page-nav-button visibility changes

The visiblePageNavButtons property is used to determine the next
focusable MozPageNavButton. However this property was being cached when
the slotchange event fires, so if the visibility changes before another
slotchange event the old state is cached.

Cache only the pageNavButtons in the slotchange event, and compute
visiblePageNavButtons each time they're used.

- Bug: [2042186](https://bugzilla.mozilla.org/show_bug.cgi?id=2042186)
- Revision: [D302363](https://phabricator.services.mozilla.com/D302363)
- Committed on: 2026-05-28

### Set nativeTheme values for Nova design tokens

This causes the value from Figma to be set for the browser theme when
necessary. We could potentially avoid some duplication by instead doing
this at CSS export time.

- Bug: [2041836](https://bugzilla.mozilla.org/show_bug.cgi?id=2041836)
- Revision: [D302168](https://phabricator.services.mozilla.com/D302168)
- Committed on: 2026-05-28

### Add to moz-page-nav-button support for a new title attribute forwarded to the wrapped button or link element

This patch is adding support for a title Fluent localized property to
the moz-page-nav-button element which has to be set to make sure that
the moz-page-nav sidebar entries are staying labelled also when the
sidebar is in collapsed mode.

- Bug: [2040971](https://bugzilla.mozilla.org/show_bug.cgi?id=2040971)
- Revision: [D302550](https://phabricator.services.mozilla.com/D302550)
- Committed on: 2026-05-28

### moz-message-bar style update

- Bug: [2027910](https://bugzilla.mozilla.org/show_bug.cgi?id=2027910)
- Revision: [D299430](https://phabricator.services.mozilla.com/D299430)
- Committed on: 2026-05-27

### Create a moz-button variant to replace toolbarbutton.subviewbutton elements

- Bug: [2024711](https://bugzilla.mozilla.org/show_bug.cgi?id=2024711)
- Revision: [D297725](https://phabricator.services.mozilla.com/D297725)
- Committed on: 2026-05-27

### Fork media-query-no-invalid stylelint rule to allow -moz-pref

- Bug: [2038250](https://bugzilla.mozilla.org/show_bug.cgi?id=2038250)
- Revision: [D299653](https://phabricator.services.mozilla.com/D299653)
- Committed on: 2026-05-26

### Add timeout to cancelling of autoscroll due to scrolling -

Added timeout to prevent the accidental cancelation of autoscrolling on
high sensitvity mice.

- Bug: [1536520](https://bugzilla.mozilla.org/show_bug.cgi?id=1536520)
- Revision: [D299052](https://phabricator.services.mozilla.com/D299052)
- Committed on: 2026-05-24

### Hide non-selectable items from date picker spinner used for centering

After bug 2037688, the items added at the top of date picker spinners (used to center the first item in the spinner) now have hover effects, which they should not, because they cannot be selected. This patch hides them like before.

- Bug: [2041191](https://bugzilla.mozilla.org/show_bug.cgi?id=2041191)
- Revision: [D301685](https://phabricator.services.mozilla.com/D301685)
- Committed on: 2026-05-22

### Support a moz-button variant for .toolbarbutton-1

- Bug: [2026661](https://bugzilla.mozilla.org/show_bug.cgi?id=2026661)
- Revision: [D298593](https://phabricator.services.mozilla.com/D298593)
- Committed on: 2026-05-21

### Convert moz-input variables into JSON design tokens

- Bug: [2029186](https://bugzilla.mozilla.org/show_bug.cgi?id=2029186)
- Revision: [D294276](https://phabricator.services.mozilla.com/D294276)
- Committed on: 2026-05-21

### Always use UTC with date picker validations

Date/time pickers have no time zone component, and the min/max date objects are created as UTC (midnight when no time component is provided). Therefore, the UTC representation should always be used. This fixes validation logic being off by one day when the local time zone is behind UTC.

- Bug: [2040557](https://bugzilla.mozilla.org/show_bug.cgi?id=2040557)
- Revision: [D301230](https://phabricator.services.mozilla.com/D301230)
- Committed on: 2026-05-21

### Add Nova styling for address doorhanger

- Bug: [2034596](https://bugzilla.mozilla.org/show_bug.cgi?id=2034596)
- Revision: [D297203](https://phabricator.services.mozilla.com/D297203)
- Committed on: 2026-05-19

### Keep moz-page-nav buttons selected when navigating to sub-panes

- Bug: [2038759](https://bugzilla.mozilla.org/show_bug.cgi?id=2038759)
- Revision: [D300798](https://phabricator.services.mozilla.com/D300798)
- Committed on: 2026-05-15

### Settings search returns results by setting pane

- Bug: [2024001](https://bugzilla.mozilla.org/show_bug.cgi?id=2024001)
- Revision: [D294502](https://phabricator.services.mozilla.com/D294502)
- Committed on: 2026-05-14

### Improvements for More From Mozilla Page

Adds a few general improvements to the More From Mozilla page:

- Aligns the CTAs to the bottom of each box-item
- Fixes the Solo description
- Adds a white background to the download Firefox mobile QA code so that it looks better in dark mode
- Adds a newer Thunderbird svg logo
- Adds a newer MDN svg logo
- Also adds the Firefox logo to the center of the QR code
  - Please QA this aggressively. I've toggled various accessibility
    settings (HCR, reduce transparency, invert colors) to make sure the
    QA code still scans, and so far it does. But QR codes are strange, I
    don't want to miss an edge case.

- Bug: [2036135](https://bugzilla.mozilla.org/show_bug.cgi?id=2036135)
- Revision: [D299214](https://phabricator.services.mozilla.com/D299214)
- Committed on: 2026-05-13

### Replace moz-page-nav button getters with cached state properties for all/visible buttons

- Bug: [2037226](https://bugzilla.mozilla.org/show_bug.cgi?id=2037226)
- Revision: [D299136](https://phabricator.services.mozilla.com/D299136)
- Committed on: 2026-05-12

### Fix wrapping of .action text

Before:

{F69659558}

After:

{F69659563}

Another approach considered here was `flex-shrink: 0;` but since that prevents the text wrapping in the button it would impact the other content (see below):

{F69659751}

With the current patch:

{F69659629}

- Bug: [2033440](https://bugzilla.mozilla.org/show_bug.cgi?id=2033440)
- Revision: [D299207](https://phabricator.services.mozilla.com/D299207)
- Committed on: 2026-05-12

### Improve date picker UX when min/max values provided

The date picker panel has spinner controls to jump to a month/year. However, there are a few "weird" behaviors that seem undesirable when the input has `min` and/or `max` values provided:
1. You can scroll or use the arrow buttons to select hidden month elements, if you have the minimum or maximum year selected. Being able to select hidden items feels odd.
2. When you select a month outside the valid range from the spinner, the actual input value gets changed to a value that the webpage has explicitly indicated should not be allowed.

With date picker widgets, it is common to be able to browse months outside the valid range, but the selected value should be limited to be within the valid range. Therefore, it wouldn't be the right approach to restrict selections from the spinner, as the spinners are primarily for browsing. So, with this patch, I propose the following improvements:
1. Rather than hide invalid months from the spinner that can be selected anyway, show them again (as they were prior to bug 1823275 but slightly more visible), and also don't suppress the selection highlight
2. Add a validation so that the picker does not update the input value outside the allowed range when selecting a month/year from the spinners

- Bug: [2037688](https://bugzilla.mozilla.org/show_bug.cgi?id=2037688)
- Revision: [D299003](https://phabricator.services.mozilla.com/D299003)
- Committed on: 2026-05-12

### Convert moz-card variables into JSON design tokens

- Bug: [2029185](https://bugzilla.mozilla.org/show_bug.cgi?id=2029185)
- Revision: [D293181](https://phabricator.services.mozilla.com/D293181)
- Committed on: 2026-05-11

### Update search icon layout when shown permanently

- Bug: [2025861](https://bugzilla.mozilla.org/show_bug.cgi?id=2025861)
- Revision: [D297860](https://phabricator.services.mozilla.com/D297860)
- Committed on: 2026-05-11

### Ensure panel-list opened above moz-select doesn't overlap the button

- Bug: [2037402](https://bugzilla.mozilla.org/show_bug.cgi?id=2037402)
- Revision: [D298983](https://phabricator.services.mozilla.com/D298983)
- Committed on: 2026-05-08

### Add labels to reorderable moz-box-groups

- Bug: [2024029](https://bugzilla.mozilla.org/show_bug.cgi?id=2024029)
- Revision: [D297759](https://phabricator.services.mozilla.com/D297759)
- Committed on: 2026-05-07

### [a11y] Add aria-haspopup support to panel-item

Propagates the aria-haspopup attribute from the panel-item element to
its internal button, so that panel-item entries that open a dialog can
be annotated with aria-haspopup="dialog".

- Bug: [2037592](https://bugzilla.mozilla.org/show_bug.cgi?id=2037592)
- Revision: [D298916](https://phabricator.services.mozilla.com/D298916)
- Committed on: 2026-05-07

### Implement aria-label for moz-radio-group

- Bug: [2037052](https://bugzilla.mozilla.org/show_bug.cgi?id=2037052)
- Revision: [D298511](https://phabricator.services.mozilla.com/D298511)
- Committed on: 2026-05-07

### Add Nova styling for credit card doorhanger

- Bug: [2029258](https://bugzilla.mozilla.org/show_bug.cgi?id=2029258)
- Revision: [D292250](https://phabricator.services.mozilla.com/D292250)
- Committed on: 2026-05-06

### Part 2: Simplify search mode switcher item activation in tests

- Bug: [2034507](https://bugzilla.mozilla.org/show_bug.cgi?id=2034507)
- Revision: [D296142](https://phabricator.services.mozilla.com/D296142)
- Committed on: 2026-05-06

### Part 1: Update design tokens import code for Nova sync

- Bug: [2034198](https://bugzilla.mozilla.org/show_bug.cgi?id=2034198)
- Revision: [D295918](https://phabricator.services.mozilla.com/D295918)
- Committed on: 2026-05-06

### Catch the dynamic import rejection in the panel-list.js shim

The shim's only line was a top-level dynamic import:

  import("chrome://global/content/elements/panel-list.mjs");

When the host realm is torn down before the import settles (which
happens whenever a fresh window's about:newtab tab is closed or
navigated away mid-load), the engine rejects the import Promise with
the value `undefined` and no `.catch()` is attached, surfacing as an
"uncaught rejection: undefined" intermittent.

Add a `.catch()` that swallows the bare-`undefined` realm-teardown
rejections and logs anything else (real load failures keep their
diagnostic visibility).

- Bug: [2032128](https://bugzilla.mozilla.org/show_bug.cgi?id=2032128)
- Revision: [D298015](https://phabricator.services.mozilla.com/D298015)
- Committed on: 2026-05-05

### Make tabbrowser.js, tabbox.js and browser-ctrlTab.js forward events to content process first if keyboard lock is active

This gives content a chance to deal with the input before chrome and
potentially preventDefault() them.

- Bug: [2034292](https://bugzilla.mozilla.org/show_bug.cgi?id=2034292)
- Revision: [D296377](https://phabricator.services.mozilla.com/D296377)
- Committed on: 2026-05-05

### Convert moz-select variables into JSON design tokens

- Bug: [2029192](https://bugzilla.mozilla.org/show_bug.cgi?id=2029192)
- Revision: [D295381](https://phabricator.services.mozilla.com/D295381)
- Committed on: 2026-05-04

### panel-list with max-width becomes scrollable when overflowing

- Bug: [2036022](https://bugzilla.mozilla.org/show_bug.cgi?id=2036022)
- Revision: [D297596](https://phabricator.services.mozilla.com/D297596)
- Committed on: 2026-05-04

### Replace ownerGlobal with documentGlobal, and stop exposing ownerGlobal to JS

Bug 2033191 made sure we only call ownerGlobal on nodes.

As per the discussion in dev-platform, the front-end ~always wants
.documentGlobal. This removes ownerGlobal from the bindings. Following
patch will rename internal GetOwnerGlobal in gecko to GetRelevantGlobal
as per the HTML spec terminology.

- Bug: [2033243](https://bugzilla.mozilla.org/show_bug.cgi?id=2033243)
- Revision: [D297183](https://phabricator.services.mozilla.com/D297183)
- Committed on: 2026-05-02

### Script to pull Figma Nova variables into tree

Also add a --nova flag to run Figma import to buildtokens.

    FIGMA_ACCESS_TOKEN=api_token ./mach buildtokens --nova

- Bug: [2034201](https://bugzilla.mozilla.org/show_bug.cgi?id=2034201)
- Revision: [D295953](https://phabricator.services.mozilla.com/D295953)
- Committed on: 2026-05-01

### Convert moz-page-nav variables to design tokens

- Bug: [2029189](https://bugzilla.mozilla.org/show_bug.cgi?id=2029189)
- Revision: [D295733](https://phabricator.services.mozilla.com/D295733)
- Committed on: 2026-05-01

### adjust the code: searchfox.org/mozilla-central is now redirecting to searchfox.org/firefox-main/

- Bug: [2024589](https://bugzilla.mozilla.org/show_bug.cgi?id=2024589)
- Revision: [D288623](https://phabricator.services.mozilla.com/D288623)
- Committed on: 2026-04-30

### Add Code Connect for Nova Components

- Bug: [2030162](https://bugzilla.mozilla.org/show_bug.cgi?id=2030162)
- Revision: [D293553](https://phabricator.services.mozilla.com/D293553)
- Committed on: 2026-04-30

### Convert More From Mozilla to config-based settings

- Bug: [1968120](https://bugzilla.mozilla.org/show_bug.cgi?id=1968120)
- Revision: [D286981](https://phabricator.services.mozilla.com/D286981)
- Committed on: 2026-04-29

### Add storybook documentation for <panel-item badge-type="...">

- Bug: [2034725](https://bugzilla.mozilla.org/show_bug.cgi?id=2034725)
- Revision: [D296297](https://phabricator.services.mozilla.com/D296297)
- Committed on: 2026-04-29

### Allow drag indicator to be visible when dragging item to top of moz-reorderable-list

This patch allows the drag indicator to be visible when dragging an item to the top of the list.

A few notes on this:

  - The indicator for the top item is lower than the others as a result of this change, but it mirrors what dragging to the bottom of a list would do.
  - You do lose a bit of the left side of the indicator when dragging to the top. (see the gifs for what it looks like). That's also true already for dragging to the bottom of a list without static items ([[ https://firefoxux.github.io/firefox-desktop-components/?path=/story/ui-widgets-box-group--reorderable&globals=theme:light | An example of that can be found in storybook ]]).

Before:

{F68198517}

After:

{F68198555}

Notes:

* Other options explored - moving the indicator to `position:fixed` to side-step being clipped by the container. That seems to work pretty well but isn't as simple as this fix and I think on balance containing and clipping the indicator is probably ok.

- Bug: [2033867](https://bugzilla.mozilla.org/show_bug.cgi?id=2033867)
- Revision: [D295632](https://phabricator.services.mozilla.com/D295632)
- Committed on: 2026-04-28

### Update how splitview layout styling gets removed

* Add new code path - suspend - for when user selects a tab outside of the splitview, which will only remove certain attributes
* Update test coverage to check that certain styles are preserved in this scenerio

- Bug: [2030479](https://bugzilla.mozilla.org/show_bug.cgi?id=2030479)
- Revision: [D293958](https://phabricator.services.mozilla.com/D293958)
- Committed on: 2026-04-28

### Remove empty space from vpn-settings-get-started.svg illustration and use new padded variant of moz-promo instead

- Bug: [2032502](https://bugzilla.mozilla.org/show_bug.cgi?id=2032502)
- Revision: [D294695](https://phabricator.services.mozilla.com/D294695)
- Committed on: 2026-04-27

### Part 1: Convert Firefox Updates section to config-based prefs

- Bug: [1990961](https://bugzilla.mozilla.org/show_bug.cgi?id=1990961)
- Revision: [D281897](https://phabricator.services.mozilla.com/D281897)
- Committed on: 2026-04-24

### convert toolbar tokens to json

- Converts toolbar / toolbox tokens to json from css in design system
- Adds support for `nativeTheme` override in token json files

- Bug: [2017970](https://bugzilla.mozilla.org/show_bug.cgi?id=2017970)
- Revision: [D285627](https://phabricator.services.mozilla.com/D285627)
- Committed on: 2026-04-24

### Add support for moz-badge in panel-item elements and use it in the search mode switcher

- Bug: [2033862](https://bugzilla.mozilla.org/show_bug.cgi?id=2033862)
- Revision: [D295616](https://phabricator.services.mozilla.com/D295616)
- Committed on: 2026-04-24

### Convert moz-visual-picker-item variables into JSON design tokens

- Bug: [2029193](https://bugzilla.mozilla.org/show_bug.cgi?id=2029193)
- Revision: [D295389](https://phabricator.services.mozilla.com/D295389)
- Committed on: 2026-04-24

### moz-radio disabled state cannot be changed while the moz-radio-group is disabled

- Bug: [2027123](https://bugzilla.mozilla.org/show_bug.cgi?id=2027123)
- Revision: [D295106](https://phabricator.services.mozilla.com/D295106)
- Committed on: 2026-04-24

### moz-button with accesskey label becomes corrupted when l10nId updates dynamically

- Bug: [2022326](https://bugzilla.mozilla.org/show_bug.cgi?id=2022326)
- Revision: [D295076](https://phabricator.services.mozilla.com/D295076)
- Committed on: 2026-04-23

### Convert moz-reorderable-list variables into JSON design tokens

- Bug: [2029191](https://bugzilla.mozilla.org/show_bug.cgi?id=2029191)
- Revision: [D295329](https://phabricator.services.mozilla.com/D295329)
- Committed on: 2026-04-23

### make 'Firefox default browser' image not shift layout by flexing moz-promo and setting a height

- Bug: [2029697](https://bugzilla.mozilla.org/show_bug.cgi?id=2029697)
- Revision: [D295600](https://phabricator.services.mozilla.com/D295600)
- Committed on: 2026-04-22

### add opacity tokens

- Adds opacity to use-design-tokens stylelint rule
- Fixes occurences of opacity-related stylelint errors (does not account for all ignored files in stylelint rollout)

- Bug: [1955325](https://bugzilla.mozilla.org/show_bug.cgi?id=1955325)
- Revision: [D281108](https://phabricator.services.mozilla.com/D281108)
- Committed on: 2026-04-21

### Convert moz-promo variables into JSON design tokens

- Bug: [2029190](https://bugzilla.mozilla.org/show_bug.cgi?id=2029190)
- Revision: [D295320](https://phabricator.services.mozilla.com/D295320)
- Committed on: 2026-04-21

### Convert moz-breadcrumb variables into JSON design tokens

- Bug: [2029181](https://bugzilla.mozilla.org/show_bug.cgi?id=2029181)
- Revision: [D292915](https://phabricator.services.mozilla.com/D292915)
- Committed on: 2026-04-20

### Convert moz-box-* variables into JSON design tokens

- Bug: [2029180](https://bugzilla.mozilla.org/show_bug.cgi?id=2029180)
- Revision: [D292584](https://phabricator.services.mozilla.com/D292584)
- Committed on: 2026-04-20

### Applications Action drop-down menus sometimes have a different size when opened

- Bug: [2032365](https://bugzilla.mozilla.org/show_bug.cgi?id=2032365)
- Revision: [D294962](https://phabricator.services.mozilla.com/D294962)
- Committed on: 2026-04-17

### Simplify mouseup clicks in panel-list

- Bug: [2032052](https://bugzilla.mozilla.org/show_bug.cgi?id=2032052)
- Revision: [D294629](https://phabricator.services.mozilla.com/D294629)
- Committed on: 2026-04-17

### Prevent video controls from sending web exposed events for caption resize

And use more explicit stuff for TextTrackManager.

Remove dead casting code that was doing something similar.

Note that the resizevideocontrols codepath in TextTrackManager was dead,
because it was adding the listener to the media element, and the element
won't bubble up the shadow tree.

- Bug: [2027416](https://bugzilla.mozilla.org/show_bug.cgi?id=2027416)
- Revision: [D290699](https://phabricator.services.mozilla.com/D290699)
- Committed on: 2026-04-15

### Convert XUL in SearchModeSwitcher to HTML

- Bug: [1998985](https://bugzilla.mozilla.org/show_bug.cgi?id=1998985)
- Revision: [D289161](https://phabricator.services.mozilla.com/D289161)
- Committed on: 2026-04-14

### Use global Nova pref for design tokens

- Bug: [2030142](https://bugzilla.mozilla.org/show_bug.cgi?id=2030142)
- Revision: [D292567](https://phabricator.services.mozilla.com/D292567)
- Committed on: 2026-04-14

### Remove Emacs/Vim modelines from toolkit/

- Bug: [2023419](https://bugzilla.mozilla.org/show_bug.cgi?id=2023419)
- Revision: [D287874](https://phabricator.services.mozilla.com/D287874)
- Committed on: 2026-04-14

### Convert moz-message-bar variables into JSON design tokens

- Bug: [2029188](https://bugzilla.mozilla.org/show_bug.cgi?id=2029188)
- Revision: [D292502](https://phabricator.services.mozilla.com/D292502)
- Committed on: 2026-04-13

### Make moz-select wrapping behavior consistent

- Bug: [2017401](https://bugzilla.mozilla.org/show_bug.cgi?id=2017401)
- Revision: [D290168](https://phabricator.services.mozilla.com/D290168)
- Committed on: 2026-04-10

### Support clicking panel-list items on mouseup

- Bug: [2026264](https://bugzilla.mozilla.org/show_bug.cgi?id=2026264)
- Revision: [D289865](https://phabricator.services.mozilla.com/D289865)
- Committed on: 2026-04-10

### Part 2: Export PanelList from .mjs and create .js shim for newtab

- Bug: [2025900](https://bugzilla.mozilla.org/show_bug.cgi?id=2025900)
- Revision: [D291167](https://phabricator.services.mozilla.com/D291167)
- Committed on: 2026-04-10

### Part 1: Convert panel-list.js to ESM

- Bug: [2025900](https://bugzilla.mozilla.org/show_bug.cgi?id=2025900)
- Revision: [D291162](https://phabricator.services.mozilla.com/D291162)
- Committed on: 2026-04-10

### Use transitions to smooth out the animation when resizing Split View via keyboard

Add a CSS transition on panel width so keyboard-driven splitter resizes
animate smoothly rather than jumping discretely, which caused visible
jitter due to cross-process compositor desync. Also fix the update
width check to avoid overwriting the panel width mid-transition.

- Bug: [2014768](https://bugzilla.mozilla.org/show_bug.cgi?id=2014768)
- Revision: [D289263](https://phabricator.services.mozilla.com/D289263)
- Committed on: 2026-04-09

### Invalid selection occurs when changing select options with arrow keys

- Bug: [2017385](https://bugzilla.mozilla.org/show_bug.cgi?id=2017385)
- Revision: [D292504](https://phabricator.services.mozilla.com/D292504)
- Committed on: 2026-04-08

### Fix long strings overflowing search field in about:opentabs splitview

- Bug: [2026574](https://bugzilla.mozilla.org/show_bug.cgi?id=2026574)
- Revision: [D290346](https://phabricator.services.mozilla.com/D290346)
- Committed on: 2026-04-07

### Add border around non-scrollable area when prefers-reduced-motion is enabled

- Bug: [2028254](https://bugzilla.mozilla.org/show_bug.cgi?id=2028254)
- Revision: [D291566](https://phabricator.services.mozilla.com/D291566)
- Committed on: 2026-04-07

### Add open attribute to moz-button

- Bug: [2026268](https://bugzilla.mozilla.org/show_bug.cgi?id=2026268)
- Revision: [D290143](https://phabricator.services.mozilla.com/D290143)
- Committed on: 2026-04-07

### rework FindBar:Keypress

- Bug: [2025526](https://bugzilla.mozilla.org/show_bug.cgi?id=2025526)
- Revision: [D289830](https://phabricator.services.mozilla.com/D289830)
- Committed on: 2026-04-07

### Update moz-page-nav so it passes use-design-tokens rules

- Bug: [2021058](https://bugzilla.mozilla.org/show_bug.cgi?id=2021058)
- Revision: [D286328](https://phabricator.services.mozilla.com/D286328)
- Committed on: 2026-04-06

### UI polish pass for Settings Redesign

- Bug: [2011984](https://bugzilla.mozilla.org/show_bug.cgi?id=2011984)
- Revision: [D280122](https://phabricator.services.mozilla.com/D280122)
- Committed on: 2026-04-05

### Show breadcrumbs in settings sub-panes

- Bug: [2014603](https://bugzilla.mozilla.org/show_bug.cgi?id=2014603)
- Revision: [D281887](https://phabricator.services.mozilla.com/D281887)
- Committed on: 2026-04-02

### Fix too-large gap between navbar and main pane

- Bug: [2027100](https://bugzilla.mozilla.org/show_bug.cgi?id=2027100)
- Revision: [D291013](https://phabricator.services.mozilla.com/D291013)
- Committed on: 2026-04-01

### Match moz-badge to the design system

Also create a badge/border/radius token to handle the Nova change.

- Bug: [2019762](https://bugzilla.mozilla.org/show_bug.cgi?id=2019762)
- Revision: [D289318](https://phabricator.services.mozilla.com/D289318)
- Committed on: 2026-03-31

### Skip disabled elements in moz-box-item keyboard navigation

- Bug: [2026712](https://bugzilla.mozilla.org/show_bug.cgi?id=2026712)
- Revision: [D290279](https://phabricator.services.mozilla.com/D290279)
- Committed on: 2026-03-30

### Disabled state is not propagated to nested elements in moz-radio-group

- Bug: [2025574](https://bugzilla.mozilla.org/show_bug.cgi?id=2025574)
- Revision: [D289368](https://phabricator.services.mozilla.com/D289368)
- Committed on: 2026-03-28

### Add support for support-link slot to moz-box-item

- Bug: [2018342](https://bugzilla.mozilla.org/show_bug.cgi?id=2018342)
- Revision: [D284340](https://phabricator.services.mozilla.com/D284340)
- Committed on: 2026-03-27

### Fix keyboard navigation in moz-box-item for elements nested in a setting-control

- Bug: [2024024](https://bugzilla.mozilla.org/show_bug.cgi?id=2024024)
- Revision: [D288270](https://phabricator.services.mozilla.com/D288270)
- Committed on: 2026-03-27

### Fix RTL positioning of panel-list popover

In RTL layouts, panel-lists were positioning against the viewport edge
instead of being anchored to the panel-list trigger button. This was
caused by the UA [popover] rule setting `inset: 0`, which overrides
setAlign()'s inline-style `left` value through the CSS over-constrained
resolution. (See CSS Position 3 §6.1
https://www.w3.org/TR/css-position-3/#abs-non-replaced-width)

We reset `inset` and `padding-inline` on `:host([popover])` so the
positioning math in setAlign() isn't fighting the UA stylesheet. We also
round final position values and vertical comparison inputs to prevent
subpixel drift, and use the effective panel width, which includes
`min-width-from-anchor`, when calculating alignment so the overflow
checks are accurate.

- Bug: [2018967](https://bugzilla.mozilla.org/show_bug.cgi?id=2018967)
- Revision: [D289939](https://phabricator.services.mozilla.com/D289939)
- Committed on: 2026-03-27

### Update moz-button so it passes use-design-tokens rules

- Bug: [2019428](https://bugzilla.mozilla.org/show_bug.cgi?id=2019428)
- Revision: [D285776](https://phabricator.services.mozilla.com/D285776)
- Committed on: 2026-03-25

### Remove duplicate calls to setSplitviewActive

- Bug: [2023686](https://bugzilla.mozilla.org/show_bug.cgi?id=2023686)
- Revision: [D288029](https://phabricator.services.mozilla.com/D288029)
- Committed on: 2026-03-25

### Consolidate splitview.unsplitTabs and gBrowser.unsplitTabs

* Remove unsplitTabs from tabbrowser.js, and move logic into tabsplitview.js
* Update removeTabsFromSplitview to remove split-view-panel-active class
* Update tests to use splitview.unsplitTabs

- Bug: [2022919](https://bugzilla.mozilla.org/show_bug.cgi?id=2022919)
- Revision: [D288028](https://phabricator.services.mozilla.com/D288028)
- Committed on: 2026-03-25

### Replace Preferences Navbar with reusable Category Navigation component

- Bug: [1867385](https://bugzilla.mozilla.org/show_bug.cgi?id=1867385)
- Revision: [D283123](https://phabricator.services.mozilla.com/D283123)
- Committed on: 2026-03-25

### Split component tokens out into their own CSS files

- Bug: [2017174](https://bugzilla.mozilla.org/show_bug.cgi?id=2017174)
- Revision: [D283745](https://phabricator.services.mozilla.com/D283745)
- Committed on: 2026-03-25

### Update firefoxview breakpoint to 950px

- Bug: [1891970](https://bugzilla.mozilla.org/show_bug.cgi?id=1891970)
- Revision: [D289082](https://phabricator.services.mozilla.com/D289082)
- Committed on: 2026-03-25

### Adding alt text for example images for moz-box-item with slotted content

Adding `alt` text attribute with a sample value for the Boz Item with Slotted Content examples.

- Bug: [2022235](https://bugzilla.mozilla.org/show_bug.cgi?id=2022235)
- Revision: [D286908](https://phabricator.services.mozilla.com/D286908)
- Committed on: 2026-03-24

### Update moz-box* components so they pass use-design-tokens

- Bug: [2019434](https://bugzilla.mozilla.org/show_bug.cgi?id=2019434)
- Revision: [D285834](https://phabricator.services.mozilla.com/D285834)
- Committed on: 2026-03-19

### Part 2: Remove SessionHistoryInParent conditionals

- Bug: [1892551](https://bugzilla.mozilla.org/show_bug.cgi?id=1892551)
- Revision: [D208061](https://phabricator.services.mozilla.com/D208061)
- Committed on: 2026-03-18

### Update moz-promo so it passes use-design-tokens rules

- Bug: [2021054](https://bugzilla.mozilla.org/show_bug.cgi?id=2021054)
- Revision: [D286128](https://phabricator.services.mozilla.com/D286128)
- Committed on: 2026-03-18

### Rename design tokens for consistency

- Bug: [2013342](https://bugzilla.mozilla.org/show_bug.cgi?id=2013342)
- Revision: [D281464](https://phabricator.services.mozilla.com/D281464)
- Committed on: 2026-03-18

### Update the Smart Window logo

- Bug: [2019690](https://bugzilla.mozilla.org/show_bug.cgi?id=2019690)
- Revision: [D287386](https://phabricator.services.mozilla.com/D287386)
- Committed on: 2026-03-18
