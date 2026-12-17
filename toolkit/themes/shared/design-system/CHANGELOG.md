<!-- last-update-commit: 2df59a304f13a2678d33d895f0ee26c8d9ae68d2 -->
# Changelog: Design System

## Changes

### Stop generating the New Tab tokens file

Removes New Tab’s generated Nova token stylesheet, its generator, both imports, and the unused nova-tokens class.

- Bug: [2105944](https://bugzilla.mozilla.org/show_bug.cgi?id=2105944)
- Revision: [D352880](https://phabricator.services.mozilla.com/D352880)
- Committed on: 2026-12-16

### Paint the focused address bar CanvasText on Canvas under prefers-contrast

- Bug: [2102857](https://bugzilla.mozilla.org/show_bug.cgi?id=2102857)
- Revision: [D350264](https://phabricator.services.mozilla.com/D350264)
- Committed on: 2026-12-15

### Add a popup text color design token

New Tab's confirm and report dialogs now paint --popup-text-color, where in dark mode and under bright-text themes they inherited $in-content-page-color-dark.

- Bug: [2102878](https://bugzilla.mozilla.org/show_bug.cgi?id=2102878)
- Revision: [D350263](https://phabricator.services.mozilla.com/D350263)
- Committed on: 2026-12-15

### Paint the focused address bar Canvas and the unfocused field text FieldText under forced colors

- Bug: [2102501](https://bugzilla.mozilla.org/show_bug.cgi?id=2102501)
- Revision: [D350221](https://phabricator.services.mozilla.com/D350221)
- Committed on: 2026-12-15

### Use lightweight theme colors for selected sidebar launcher buttons and sidebar tab rows

- Bug: [2048674](https://bugzilla.mozilla.org/show_bug.cgi?id=2048674)
- Revision: [D351723](https://phabricator.services.mozilla.com/D351723)
- Committed on: 2026-12-15

### Remove unused pre-Nova non-gray 100/110 color tokens

Nova no longer defines these steps. Drop the pre-Nova copies that have
no readers. Keep gray-100, yellow-100, purple-100, violet-100, and
violet-110.

Rebuilding the sheets also records the tab-group motion durations that
tab.tokens.json already defines.

- Bug: [2097788](https://bugzilla.mozilla.org/show_bug.cgi?id=2097788)
- Revision: [D351191](https://phabricator.services.mozilla.com/D351191)
- Committed on: 2026-12-15

### Box-shadow tokens composed of offset-x, offset-y, and blur-radius tokens

- Bug: [2031304](https://bugzilla.mozilla.org/show_bug.cgi?id=2031304)
- Revision: [D349514](https://phabricator.services.mozilla.com/D349514)
- Committed on: 2026-12-15

### Run prettier when building newtab _tokens.scss

- Bug: [2104553](https://bugzilla.mozilla.org/show_bug.cgi?id=2104553)
- Revision: [D351716](https://phabricator.services.mozilla.com/D351716)
- Committed on: 2026-12-14

### Part 2: Add sidebar max- and min-width tokens

- Bug: [2100675](https://bugzilla.mozilla.org/show_bug.cgi?id=2100675)
- Revision: [D349518](https://phabricator.services.mozilla.com/D349518)
- Committed on: 2026-12-12

### Part 1: rename `--size-sidebar-*` tokens to `--sidebar-*`

- Bug: [2100675](https://bugzilla.mozilla.org/show_bug.cgi?id=2100675)
- Revision: [D349517](https://phabricator.services.mozilla.com/D349517)
- Committed on: 2026-12-12

### Point the Firefox source docs links to source.firefox.dev/docs/

The docs move from firefox-source-docs.mozilla.org to
https://source.firefox.dev/docs/, with the same paths under /docs/.

Vendored code (third_party/, security/nss/, testing/web-platform/tests/) is
left to its upstream. The link in the localized ScrollLinkedEffectFound3
string isn't changed either, as that needs a new string ID.

- Bug: [2096593](https://bugzilla.mozilla.org/show_bug.cgi?id=2096593)
- Revision: [D346206](https://phabricator.services.mozilla.com/D346206)
- Committed on: 2026-12-09

### Update some tabs.css values for use-design-tokens rule

- Bug: [2022987](https://bugzilla.mozilla.org/show_bug.cgi?id=2022987)
- Revision: [D337619](https://phabricator.services.mozilla.com/D337619)
- Committed on: 2026-12-08

### Remove the --promo-border-color-vibrant token to fix the vibrant moz-promo border

--promo-border-color-vibrant resolves to --promo-border-color,
which the vibrant rule sets back to --promo-border-color-vibrant. The cycle
invalidates both, so the vibrant promo lost its border outside high contrast.
Both tokens have the same value under Nova, so we can remove the vibrant one.

- Bug: [2083580](https://bugzilla.mozilla.org/show_bug.cgi?id=2083580)
- Revision: [D348823](https://phabricator.services.mozilla.com/D348823)
- Committed on: 2026-12-08

### Regenerate the stale design-token dist files

Bug 2079098, bug 2084375 and bug 2084633 changed token sources without
regenerating their ./mach buildtokens output.

high-contrast-tokens.mjs now lists the forced-colors value of
--promo-message-text-color-vibrant, so stylelint flags the Smart Window
promo's unguarded override of it. Guard its vibrant text color overrides
with @media not (forced-colors) so the promo uses the token's
forced-colors values.

- Bug: [2101712](https://bugzilla.mozilla.org/show_bug.cgi?id=2101712)
- Revision: [D349372](https://phabricator.services.mozilla.com/D349372)
- Committed on: 2026-12-08

### Animate toolbar button hover and press with motion tokens

Fade the hover background and shrink the icon on press. Only the image
inside a toolbar button's icon box scales, so the background, radius and
focus ring stay put and nothing reflows. moz-button's toolbar variant,
which the sidebar launcher uses, gets the same motion.

- Bug: [2084655](https://bugzilla.mozilla.org/show_bug.cgi?id=2084655)
- Revision: [D344792](https://phabricator.services.mozilla.com/D344792)
- Committed on: 2026-12-07

### Run Storybook motion previews with one button

Keep previews still until Run all is pressed. Each press of Run all
plays one cycle of every visible motion preview.

- Bug: [2089219](https://bugzilla.mozilla.org/show_bug.cgi?id=2089219)
- Revision: [D340044](https://phabricator.services.mozilla.com/D340044)
- Committed on: 2026-12-04

### Update urlbar result favicon size to use --icon-size-medium

Changes in this revision:
1. Add a temporary browser.urlbar.uiImprovements2098337.featureGate pref
   (enabled on Nightly) to gate the changes below.
2. Set --urlbarview-favicon-size to --icon-size-medium (20px) in
   urlbarview.tokens.json, with ignoreFigma because the Figma export still has
   icon/size.
3. Add an --urlbarview-row-icon-column-width token (32px) and center the row
   icons in it, instead of in the 28px rich search suggestion icon size.
4. Keep Acorn icons (chrome:// URLs) at 16px: UrlbarView sets an acorn-icon
   attribute on rows whose icon is one, and the CSS sets --urlbarview-icon-size
   to --urlbarview-acorn-icon-size for them. The Switch to Tab icon uses the
   same size.

- Bug: [2098421](https://bugzilla.mozilla.org/show_bug.cgi?id=2098421)
- Revision: [D346777](https://phabricator.services.mozilla.com/D346777)
- Committed on: 2026-12-04

### Use a neutral gray for table header cells instead of the accent color

Since the accent color became purple, the header column of tables on internal
pages such as about:profiles and about:support is overwhelming.

- Bug: [2079098](https://bugzilla.mozilla.org/show_bug.cgi?id=2079098)
- Revision: [D331492](https://phabricator.services.mozilla.com/D331492)
- Committed on: 2026-12-03

### Add a forced-colors value for the moz-promo type vibrant text color token

In HCM vibrant moz-promo message text had poor contrast because
--promo-message-text-color-vibrant had no forced-colors value.
This adds CanvasText as the forced-colors value, so the text stays paired with the vibrant background.

This also removes the temporary forced-colors override from the sidebar
pinned tabs promo, which was added as a stopgap for this bug.

- Bug: [2084375](https://bugzilla.mozilla.org/show_bug.cgi?id=2084375)
- Revision: [D337743](https://phabricator.services.mozilla.com/D337743)
- Committed on: 2026-12-02

### Use styleMap in the tokens table story

We no longer allow setting the style attribute with a dynamic value from
a Lit template. Using the styleMap() directive moves this to the JS API
which is allowed.

- Bug: [2096635](https://bugzilla.mozilla.org/show_bug.cgi?id=2096635)
- Revision: [D345386](https://phabricator.services.mozilla.com/D345386)
- Committed on: 2026-12-02

### Check that component design tokens resolve to valid values

The check now skips environments with browser.nova.enabled off for the realm sheets too, since tab.tokens.css's --tab-group-gray tokens reference primitives that only the Nova layer declares.

- Bug: [2091974](https://bugzilla.mozilla.org/show_bug.cgi?id=2091974)
- Revision: [D346153](https://phabricator.services.mozilla.com/D346153)
- Committed on: 2026-12-02

### Check in CI that every design token resolves to a valid value

- Bug: [2090765](https://bugzilla.mozilla.org/show_bug.cgi?id=2090765)
- Revision: [D340746](https://phabricator.services.mozilla.com/D340746)
- Committed on: 2026-12-02

### Give the Nova sidebar border token a fallback for the in-content realm

- Bug: [2090765](https://bugzilla.mozilla.org/show_bug.cgi?id=2090765)
- Revision: [D343499](https://phabricator.services.mozilla.com/D343499)
- Committed on: 2026-12-02

### Use motion design tokens for the confirmation hint

Adds --confirmation-hint-motion-* tokens from the Nova motion spec and uses
them for the hint's reveal, checkmark, visible duration and the delay before
the bookmark hint appears.

- Bug: [2084638](https://bugzilla.mozilla.org/show_bug.cgi?id=2084638)
- Revision: [D345396](https://phabricator.services.mozilla.com/D345396)
- Committed on: 2026-12-02

### Guard the token overrides that hide the tokens' high-contrast values

The sweep is value-neutral outside forced colors and prefers-contrast. Under those, the newly guarded overrides give way to the tokens' own high-contrast values.

The seven overrides it leaves unguarded keep their values on purpose; the next commit, which enables the stylelint rule, marks them with a disable comment and the reason.

- Bug: [2090679](https://bugzilla.mozilla.org/show_bug.cgi?id=2090679)
- Revision: [D341321](https://phabricator.services.mozilla.com/D341321)
- Committed on: 2026-12-02

### Animate the tab hover preview with motion tokens

The preview drops in from the tab and scales out of the corner nearest it. With
vertical tabs it slides in sideways instead, from the side the tab is on, which
needs popup.css to support a horizontal offset.

- Bug: [2084633](https://bugzilla.mozilla.org/show_bug.cgi?id=2084633)
- Revision: [D330028](https://phabricator.services.mozilla.com/D330028)
- Committed on: 2026-12-01

### Make buildtokens list the tokens that have prefers-contrast or forced-colors values

- Bug: [2090679](https://bugzilla.mozilla.org/show_bug.cgi?id=2090679)
- Revision: [D340721](https://phabricator.services.mozilla.com/D340721)
- Committed on: 2026-11-27

### Replace (forced-colors: active) with the boolean forced-colors media query

(forced-colors: active) never matches browser chrome under Windows high contrast mode, which is in the requested state, and in content it is equivalent to the boolean query, so this changes only Windows chrome under high contrast mode.

There, both blocks in smartwindowGroupTabs.css and the empty-state block in agent-monitor-panel.css start to apply, and feature callouts, which load aboutwelcome.css into chrome through FeatureCallout.sys.mjs, now get its picker, carousel-nav and multi-select system-color blocks.

- Bug: [2090680](https://bugzilla.mozilla.org/show_bug.cgi?id=2090680)
- Revision: [D341043](https://phabricator.services.mozilla.com/D341043)
- Committed on: 2026-11-26

### Animate the submenus of toolbar dropdowns with motion tokens

Drill between a panelview and its subview rather than sliding: the subview is
stacked on top of the view it was opened from and moves into place from the end
side, with the two views swapping opacity outright as it goes and the view
underneath holding still. Going back plays the motion in reverse and fills it
back in: there the pair cross-fades over the move, and the view underneath
travels back in from the start side as the subview leaves towards the end one.

Add --panel-subview-motion-duration-{enter,exit,parent-exit,fade-reduced} and
--panel-subview-motion-easing{,-fade} to the design system and time the
animation off those, the easings aliasing --motion-easing-emphasized for the
transforms and --motion-easing-standard for the opacities that do fade.

Stacking the views composites one over the other, which lets whatever is behind
them show through while neither is opaque, and a theme's `popup` colour keeps
its alpha where the accent and text colours have theirs stripped. So rather
than paint the panel background onto the subview, give the two views opacities
that sum to 1 at every frame and add their contributions with plus-lighter over
an isolated view stack: the pair then covers exactly what one view on its own
does, whatever the panel paints behind them. View transitions cross-fade their
snapshots the same way, see -ua-mix-blend-mode-plus-lighter in ua.css.

With prefers-reduced-motion the views no longer hard cut on macOS; they
cross-fade in place at --panel-subview-motion-duration-fade-reduced. On
Windows and GTK the setting is derived from a more general "enable animations"
one, which the panel already takes as covering its own fade rather than just
its movement, so there the drill doesn't run at all.

- Bug: [2084630](https://bugzilla.mozilla.org/show_bug.cgi?id=2084630)
- Revision: [D328929](https://phabricator.services.mozilla.com/D328929)
- Committed on: 2026-11-23

### Use logical properties for spacing/positioning in toolkit/themes

- Bug: [1996168](https://bugzilla.mozilla.org/show_bug.cgi?id=1996168)
- Revision: [D337194](https://phabricator.services.mozilla.com/D337194)
- Committed on: 2026-11-18

### use Nova tab group token values by default

This patch makes the base layer for tab.tokens.css reflect the Nova values for tab group tokens while leaving tabs.css unchanged to override Proton values for those tokens.

It looks like the current state was:
1. tab.tokens.css base layer describes older values for Nova
2. tab.tokens.css Nova layer describes the latest values for Nova
3. tabs.css describes the Proton values

Parts 1 and 2 were confusing because some values are different and some token definitions were missing. This patch makes the base token layer set all of the Nova tokens with Nova values.

This change accomplishes two goals:
1. fixes bug 2085931 by making sure each tab group token's `invert` counterpart is a correct light-dark swap of the non-inverted token
2. makes it easier to clean up Proton tab group tokens, since they are now clearly in one location in tabs.css

- Bug: [2085931](https://bugzilla.mozilla.org/show_bug.cgi?id=2085931)
- Revision: [D337267](https://phabricator.services.mozilla.com/D337267)
- Committed on: 2026-11-12

### Export design tokens into multiple files for web

- Bug: [2080248](https://bugzilla.mozilla.org/show_bug.cgi?id=2080248)
- Revision: [D338316](https://phabricator.services.mozilla.com/D338316)
- Committed on: 2026-11-07

### Export design tokens for the web

- Bug: [2077247](https://bugzilla.mozilla.org/show_bug.cgi?id=2077247)
- Revision: [D338315](https://phabricator.services.mozilla.com/D338315)
- Committed on: 2026-11-07

### Document what the design token tests cover

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336431](https://phabricator.services.mozilla.com/D336431)
- Committed on: 2026-11-04

### Document the built-in theme manifests generated from token JSON

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336430](https://phabricator.services.mozilla.com/D336430)
- Committed on: 2026-11-04

### Document where the design token generator reads and writes, and where it writes a token's comment

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336429](https://phabricator.services.mozilla.com/D336429)
- Committed on: 2026-11-04

### Document how the design token layer order is generated

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336428](https://phabricator.services.mozilla.com/D336428)
- Committed on: 2026-11-04

### Fix the design token docs' dead links and their account of which layer each theme paints

The page said a lightweight theme applies the native theme; it paints the nativeTheme values from tokens-foundation while (-moz-native-theme) reads false for it.

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336427](https://phabricator.services.mozilla.com/D336427)
- Committed on: 2026-11-04

### Document how ./mach buildtokens --import-figma brings Figma values into the Nova token overrides

- Bug: [2085331](https://bugzilla.mozilla.org/show_bug.cgi?id=2085331)
- Revision: [D336345](https://phabricator.services.mozilla.com/D336345)
- Committed on: 2026-11-04

### Update sidebar motion tokens

- Bug: [2086759](https://bugzilla.mozilla.org/show_bug.cgi?id=2086759)
- Revision: [D337727](https://phabricator.services.mozilla.com/D337727)
- Committed on: 2026-11-03

### Make --text-color-deemphasized resolve to currentColor under prefers-contrast

The previous inherit value left the token invalid on :root, so fill fell back to black.

- Bug: [2083711](https://bugzilla.mozilla.org/show_bug.cgi?id=2083711)
- Revision: [D338702](https://phabricator.services.mozilla.com/D338702)
- Committed on: 2026-11-03

### Animate panels with the panel motion tokens

Panels now drop 4px and scale out of the corner they hang from, rather than
sliding 70px. macOS animates the -moz-window-* properties as before, so the
native window shadow comes along and the system is not asked to recompute the
window's shape mid-animation; since bug 2080204 those honour transform-origin,
so a single declaration pivots both paths on the same corner. There the panel
only scales, with no drop.

The durations, the curve and the distances they animate over live in the design
system as panel tokens, with --panel-motion-easing referencing
--motion-easing-emphasized from bug 2083138 so the curve is named in one place.

- Bug: [2083140](https://bugzilla.mozilla.org/show_bug.cgi?id=2083140)
- Revision: [D328873](https://phabricator.services.mozilla.com/D328873)
- Committed on: 2026-10-30

### Switch from eslint-plugin-import to eslint-plugin-import-x (comment-only changes for ESLint)

- Bug: [2086287](https://bugzilla.mozilla.org/show_bug.cgi?id=2086287)
- Revision: [D337324](https://phabricator.services.mozilla.com/D337324)
- Committed on: 2026-10-30

### Add the Nova motion easing tokens to the design system

--motion-easing-emphasized and --motion-easing-standard are shared by the motion
work blocking on this bug, so they move out of sidebar.css and into the design
system. The sidebar keeps its own duration tokens.

The new "motion" token category keeps them out of the uncategorized bucket, and
gives the storybook table a preview that animates with the curve rather than
the generic swatch, which would emit an invalid "motion:" declaration.

- Bug: [2083138](https://bugzilla.mozilla.org/show_bug.cgi?id=2083138)
- Revision: [D336156](https://phabricator.services.mozilla.com/D336156)
- Committed on: 2026-10-28

### Use currentColor for the ghost and menu text colors that follow the surrounding text (no visible change)

A token set to `inherit` leaves the custom property empty, so it only works where no `light-dark()` or `color-mix()` wraps it; `currentColor` stays valid there. Every reader sets `color`, where the two compute the same.

- Bug: [2084656](https://bugzilla.mozilla.org/show_bug.cgi?id=2084656)
- Revision: [D336052](https://phabricator.services.mozilla.com/D336052)
- Committed on: 2026-10-28

### Use the ghost text colors for menu items in Nova dark too (no visible change)

Figma's dark values for disabled, hovered, pressed and selected menu items never painted: in chrome the ghost tokens are `inherit`, which invalidates the whole `light-dark()` so the color inherits, and in-content both sides already resolve to the same color.

- Bug: [2084656](https://bugzilla.mozilla.org/show_bug.cgi?id=2084656)
- Revision: [D336050](https://phabricator.services.mozilla.com/D336050)
- Committed on: 2026-10-28

### Make toolbar button icons and high contrast menu and disabled text follow the surrounding text color

The light icon fill mixes 69% of `currentColor` with transparent, which matches the old `color.gray.70` over the default light toolbar. Nova keeps its fixed icon colors, so the `fill` rules stay in `@media (forced-colors)`.

Outside Nova in light, hovered and pressed icons get 12-27 levels darker because the translucent fill composites over the hover and active backgrounds. Under prefers-contrast, menu items take the panel's text color. Under forced colors, disabled buttons in the panel's combined button items, such as the zoom controls, get GrayText like other disabled menu items.

- Bug: [2084656](https://bugzilla.mozilla.org/show_bug.cgi?id=2084656)
- Revision: [D336049](https://phabricator.services.mozilla.com/D336049)
- Committed on: 2026-10-23

### Give chrome the high contrast values of --button-text-color-ghost-disabled

- Bug: [2084519](https://bugzilla.mozilla.org/show_bug.cgi?id=2084519)
- Revision: [D335929](https://phabricator.services.mozilla.com/D335929)
- Committed on: 2026-10-22

### Prevent Nova infobar warning icon border from clipping in forced-colors

Draw the Nova message bar icon divider with border-inline-end only, remove
the padding-offset token, and drop the infobar icon ring so forced-colors
does not clip the warning icon.

- Bug: [2066751](https://bugzilla.mozilla.org/show_bug.cgi?id=2066751)
- Revision: [D327844](https://phabricator.services.mozilla.com/D327844)
- Committed on: 2026-10-20

### Use disabled toolbar button tokens in forced colors

Define forced-colors opacity, disabled icon fill, and disabled outline tokens for toolbar buttons. Apply disabled colors to primary toolbar buttons, tab-strip and menu scroll buttons, the Library toolbar, and overflow and subview buttons. Keep ordinary toolbar buttons draggable during customization, with the overflow and menu button exceptions. Preserve the enabled outline and hover icon fill for the temporarily disabled reload button.

- Bug: [2074906](https://bugzilla.mozilla.org/show_bug.cgi?id=2074906)
- Revision: [D330167](https://phabricator.services.mozilla.com/D330167)
- Committed on: 2026-10-17

### Keep the Nova address bar background unaffected by the Mica toolbar background

- Bug: [2081318](https://bugzilla.mozilla.org/show_bug.cgi?id=2081318)
- Revision: [D334413](https://phabricator.services.mozilla.com/D334413)
- Committed on: 2026-10-16

### Part 1: Include Nova-only tokens in stylelint use-design-tokens rule

- Bug: [2028226](https://bugzilla.mozilla.org/show_bug.cgi?id=2028226)
- Revision: [D328192](https://phabricator.services.mozilla.com/D328192)
- Committed on: 2026-10-14

### Even out the panel-list padding and make its corners concentric with its items in Nova

- Bug: [2064788](https://bugzilla.mozilla.org/show_bug.cgi?id=2064788)
- Revision: [D322517](https://phabricator.services.mozilla.com/D322517)
- Committed on: 2026-10-13

### Update toolbarbutton-icons.css to pass use-design-tokens

- Bug: [2022988](https://bugzilla.mozilla.org/show_bug.cgi?id=2022988)
- Revision: [D329028](https://phabricator.services.mozilla.com/D329028)
- Committed on: 2026-10-13

### add dialog tokens and Nova overrides

Since it'll be too much lift to create a moz-dialog element right now I'm creating some dialog tokens so we can at least standardize how we're styling existing dialog elements. This patch applies the tokens to content-area dialogs like those triggered via `window.alert`.

- Bug: [2049387](https://bugzilla.mozilla.org/show_bug.cgi?id=2049387)
- Revision: [D310151](https://phabricator.services.mozilla.com/D310151)
- Committed on: 2026-10-09

### Fix Nova compact mode panel border radius concentricity

Updates the menu item radius to reflect reality (the items were displaying with 14px as they are too short to display 16px) and updates the panel radius to be concentric (by adding the now-consistent item radius and the margin together).

- Bug: [2057771](https://bugzilla.mozilla.org/show_bug.cgi?id=2057771)
- Revision: [D327726](https://phabricator.services.mozilla.com/D327726)
- Committed on: 2026-10-06

### Rename input tokens to differentiate between shared and specialized tokens

- Bug: [2045965](https://bugzilla.mozilla.org/show_bug.cgi?id=2045965)
- Revision: [D327420](https://phabricator.services.mozilla.com/D327420)
- Committed on: 2026-10-06

### Add panel footer color tokens for the downloads summary and the UITour tooltip buttons, and remove the dimmed background tokens

Thunderbird still uses --panel-background-color-dimmed until bug 2075611 lands.

- Bug: [2075556](https://bugzilla.mozilla.org/show_bug.cgi?id=2075556)
- Revision: [D329289](https://phabricator.services.mozilla.com/D329289)
- Committed on: 2026-10-06

### Use the urlbar box colors for the search mode switcher

- Bug: [2068504](https://bugzilla.mozilla.org/show_bug.cgi?id=2068504)
- Revision: [D323461](https://phabricator.services.mozilla.com/D323461)
- Committed on: 2026-09-30

### Move the urlbar view's hover and selected states off the dimmed and toolbar button tokens

Under Nova's in-app themes, the row hover, the selected row and the urlbar box are a color-mix of currentColor approximating the toolbar button hover and active colors, and the selected row's text is currentColor. Webextension themes set --toolbarbutton-background-color-hover and -active through button_background_hover and button_background_active, and those colors may not contrast with the urlbar field, so the native theme and webextension themes take the ghost button hover color and SelectedItem instead.

Under prefers-contrast a selected row paints the list item hover pair, SelectedItem on SelectedItemText, and a hovered row stays a color-mix of currentColor so the two remain distinct.

The urlbar box doesn't reference the row hover token because the row's native theme value, ghost hover, resolves to SelectedItemText under forced colors.

The action button background derived from the row hover token and now spells out the values it resolved to, so it doesn't change; its missing high contrast values are bug 2075626.

The design system's test now requires every token family with a text color to declare one for each of its background variants, so the stylelint rule's message for a missing counterpart became obsolete.

- Bug: [2075556](https://bugzilla.mozilla.org/show_bug.cgi?id=2075556)
- Revision: [D329285](https://phabricator.services.mozilla.com/D329285)
- Committed on: 2026-09-30

### Add the missing text color tokens for background variants, and test that none goes missing again

The new tokens alias their component's base text color, so the sweep renders nothing differently: the two panel sites sit in arrow panels, which do not redefine --panel-text-color, and the urlbar box text color is inherit. With every variant paired, the rule's suggestion to fall back to the base text color can no longer fire, so it goes.

- Bug: [2075554](https://bugzilla.mozilla.org/show_bug.cgi?id=2075554)
- Revision: [D329153](https://phabricator.services.mozilla.com/D329153)
- Committed on: 2026-09-29

### Make the design system's test runner wait for its tests before reporting

Each test is async, so runTests counted every pending Promise as a pass and the job could only fail through its TEST-UNEXPECTED-FAIL lines.

- Bug: [2075554](https://bugzilla.mozilla.org/show_bug.cgi?id=2075554)
- Revision: [D329152](https://phabricator.services.mozilla.com/D329152)
- Committed on: 2026-09-29

### Add moz-toggle disabled tokens to make it visually apparent in High Contrast Mode

- Bug: [2073363](https://bugzilla.mozilla.org/show_bug.cgi?id=2073363)
- Revision: [D327499](https://phabricator.services.mozilla.com/D327499)
- Committed on: 2026-09-25

### Fix button ghost text color on HCM mode

- Bug: [2058135](https://bugzilla.mozilla.org/show_bug.cgi?id=2058135)
- Revision: [D327971](https://phabricator.services.mozilla.com/D327971)
- Committed on: 2026-09-25

### Update moz-page-nav HCM colors

- Bug: [1998241](https://bugzilla.mozilla.org/show_bug.cgi?id=1998241)
- Revision: [D321758](https://phabricator.services.mozilla.com/D321758)
- Committed on: 2026-09-25

### Don't use proton accent color for LWT links, focus

Previously we were forcing our brand blue/cyan color for some properties
when a LWT was installed. This resulted in some elements getting the
blue/cyan focus color and others getting the system AccentColor.

The system AccentColor is already used for primary buttons and
checkbox/radio fills, and it's technically configurable by the user. Use
the LinkText/AccentColor in LWTs to improve consistency.

- Bug: [2067215](https://bugzilla.mozilla.org/show_bug.cgi?id=2067215)
- Revision: [D324404](https://phabricator.services.mozilla.com/D324404)
- Committed on: 2026-09-25

### Use correct HCM colors for toolbarbutton-1

- Bug: [2023649](https://bugzilla.mozilla.org/show_bug.cgi?id=2023649)
- Revision: [D321706](https://phabricator.services.mozilla.com/D321706)
- Committed on: 2026-09-23

### Improve nova button hover / active color tokens

Make the default button hover / active backgrounds semi-transparent tints
of the accent color instead of opaque desaturated violets. Ghost buttons
keep referencing the default button tokens.

The mix percentages are chosen so that over the usual backdrops (white
in light mode, the toolbox / box backgrounds in dark mode) the result is
very close to the previous opaque colors, while still giving some more
contrast on hover in places that are already purple like inactive tabs.

- Bug: [2070271](https://bugzilla.mozilla.org/show_bug.cgi?id=2070271)
- Revision: [D326748](https://phabricator.services.mozilla.com/D326748)
- Committed on: 2026-09-23

### Tab close button should use currentColor

And the ghost tokens.

Otherwise it's invisible on themes with a contrasting active tab.

The border color I left alone because of HCM.

- Bug: [2070271](https://bugzilla.mozilla.org/show_bug.cgi?id=2070271)
- Revision: [D324655](https://phabricator.services.mozilla.com/D324655)
- Committed on: 2026-09-23

### Tag the nested CSS examples for a lexer that can read them

Pygments has no support for CSS nesting, so its css lexer errors on the
first @layer or @media inside a rule and Sphinx warns before retrying in
relaxed mode. Its scss lexer parses those, so use it for the examples that
nest.

The ghost button example in the HCM checklist needs more than that: the
scss lexer rejects a percentage in a value, which the color-mix() call
there has, so no lexer reads the whole block. Mark it as forced instead,
which keeps the relaxed-mode highlighting without the warning.

- Bug: [2073555](https://bugzilla.mozilla.org/show_bug.cgi?id=2073555)
- Revision: [D327404](https://phabricator.services.mozilla.com/D327404)
- Committed on: 2026-09-19

### Fix moz-toggle colors in HCM with Nova enabled

- Bug: [2072756](https://bugzilla.mozilla.org/show_bug.cgi?id=2072756)
- Revision: [D327238](https://phabricator.services.mozilla.com/D327238)
- Committed on: 2026-09-18

### Use currentColor to accent default nativeTheme buttons

- Bug: [2072258](https://bugzilla.mozilla.org/show_bug.cgi?id=2072258)
- Revision: [D326274](https://phabricator.services.mozilla.com/D326274)
- Committed on: 2026-09-17

### Update attention dot color (light and dark modes)

- Bug: [2061802](https://bugzilla.mozilla.org/show_bug.cgi?id=2061802)
- Revision: [D325502](https://phabricator.services.mozilla.com/D325502)
- Committed on: 2026-09-16

### Stop deriving the notification bar's top border from the toolbar separator color

- Bug: [2070963](https://bugzilla.mozilla.org/show_bug.cgi?id=2070963)
- Revision: [D325586](https://phabricator.services.mozilla.com/D325586)
- Committed on: 2026-09-16

### Fix toggle color contrast in platform

- Bug: [2071002](https://bugzilla.mozilla.org/show_bug.cgi?id=2071002)
- Revision: [D325129](https://phabricator.services.mozilla.com/D325129)
- Committed on: 2026-09-15

### Let --border-color-deemphasized have transparency across brand and platform

The value moves to the shared foundation layer, so --panel-border-color and --popup-border-color in content under Nova follow it.

The Nova block repeats the color-mix because the Figma export writes transparent for a brand value it doesn't find.

- Bug: [2071730](https://bugzilla.mozilla.org/show_bug.cgi?id=2071730)
- Revision: [D325753](https://phabricator.services.mozilla.com/D325753)
- Committed on: 2026-09-15

### Document the token generation pipeline and chrome's rem in the design-token docs

- Bug: [2071602](https://bugzilla.mozilla.org/show_bug.cgi?id=2071602)
- Revision: [D325614](https://phabricator.services.mozilla.com/D325614)
- Committed on: 2026-09-15

### Update link focus outline border radius in Nova

- Bug: [2064466](https://bugzilla.mozilla.org/show_bug.cgi?id=2064466)
- Revision: [D321429](https://phabricator.services.mozilla.com/D321429)
- Committed on: 2026-09-14

### Expose --font-size-small to chrome documents

Provide `--font-size-small` in chrome documents and target its relative
font size to be >= 11px. On macOS this means using 1rem, on Windows it's
(11 / 12)rem and Linux is left unchanged at expected 12.72px (14.6719 * 0.867)

- Bug: [2064736](https://bugzilla.mozilla.org/show_bug.cgi?id=2064736)
- Revision: [D319833](https://phabricator.services.mozilla.com/D319833)
- Committed on: 2026-09-14

### Give the ghost button's resting text color a high contrast value in chrome

Only chrome changes: in-content already resolved both values through the brand layer.

- Bug: [2071707](https://bugzilla.mozilla.org/show_bug.cgi?id=2071707)
- Revision: [D325787](https://phabricator.services.mozilla.com/D325787)
- Committed on: 2026-09-14

### Use a currentColor color-mix for the ghost button hover and active backgrounds in the native theme

The toolbar button tokens map back to ghost, restoring the reference bug 2069042 removed; every regime resolves to the value it did before.

Ghost's forced-colors values become explicit: the pinned native-theme value shadows the ones it inherited through --button-background-color-hover and -active.

- Bug: [2071704](https://bugzilla.mozilla.org/show_bug.cgi?id=2071704)
- Revision: [D325786](https://phabricator.services.mozilla.com/D325786)
- Committed on: 2026-09-14

### Use input tokens for the new tab search bar

The brand value the input text color gains is the page text color moz-input-text already inherited in-content.

- Bug: [2071359](https://bugzilla.mozilla.org/show_bug.cgi?id=2071359)
- Revision: [D325585](https://phabricator.services.mozilla.com/D325585)
- Committed on: 2026-09-12

### Message bar spec update for Nova

- Bug: [2054561](https://bugzilla.mozilla.org/show_bug.cgi?id=2054561)
- Revision: [D311913](https://phabricator.services.mozilla.com/D311913)
- Committed on: 2026-09-11

### Fix newtab context menu button colors

- Bug: [2070294](https://bugzilla.mozilla.org/show_bug.cgi?id=2070294)
- Revision: [D324732](https://phabricator.services.mozilla.com/D324732)
- Committed on: 2026-09-11

### Fix menu styles in Windows HCM

- Bug: [2037167](https://bugzilla.mozilla.org/show_bug.cgi?id=2037167)
- Revision: [D320202](https://phabricator.services.mozilla.com/D320202)
- Committed on: 2026-09-10

### Rename tab tokens for naming consistency

- Bug: [2037111](https://bugzilla.mozilla.org/show_bug.cgi?id=2037111)
- Revision: [D321985](https://phabricator.services.mozilla.com/D321985)
- Committed on: 2026-09-10

### Fix inactive perf and Nova overrides for nativeTheme

Regressions from bug 2069497

- Bug: [2070969](https://bugzilla.mozilla.org/show_bug.cgi?id=2070969)
- Revision: [D325048](https://phabricator.services.mozilla.com/D325048)
- Committed on: 2026-09-10

### Drop the always-zero --panel-menuitem-margin-block

- Bug: [2069604](https://bugzilla.mozilla.org/show_bug.cgi?id=2069604)
- Revision: [D324634](https://phabricator.services.mozilla.com/D324634)
- Committed on: 2026-09-10

### Update the Nova light/dark theme with latest design

- Bug: [2069497](https://bugzilla.mozilla.org/show_bug.cgi?id=2069497)
- Revision: [D324837](https://phabricator.services.mozilla.com/D324837)
- Committed on: 2026-09-10

### Name the real pref in the generated newtab tokens header

- Bug: [2069383](https://bugzilla.mozilla.org/show_bug.cgi?id=2069383)
- Revision: [D323734](https://phabricator.services.mozilla.com/D323734)
- Committed on: 2026-09-10

### Put the generated newtab Nova tokens in cascade layers and add the missing prefers-contrast overrides

Every declaration in the generated _tokens.scss is re-indented, so the only substantive change there is the new prefers-contrast block.

- Bug: [2069383](https://bugzilla.mozilla.org/show_bug.cgi?id=2069383)
- Revision: [D323733](https://phabricator.services.mozilla.com/D323733)
- Committed on: 2026-09-10

### Give the surfaces that paint a token background a text color

Most of these are value-neutral in the default theme, where the text token resolves to the color the surface already inherited and the background token is often a currentColor wash of it; they take effect under forced colors, a lightweight theme and Nova. Visible by default are the app menu's sync-setup button in light mode, about:welcome's selection flair, which was rendering white text on a pale violet fill, the Top Sites edit dialog, taking CanvasText from the UA sheet, and Proton's urlbar result-menu button, where Nova's already carries the color. smartwindow-panel-list also gains the text counterpart of the button hover background it remaps into the panel's palette.

- Bug: [2068024](https://bugzilla.mozilla.org/show_bug.cgi?id=2068024)
- Revision: [D322595](https://phabricator.services.mozilla.com/D322595)
- Committed on: 2026-09-10

### Update interactive border-color token (light mode)

- Bug: [2067893](https://bugzilla.mozilla.org/show_bug.cgi?id=2067893)
- Revision: [D324780](https://phabricator.services.mozilla.com/D324780)
- Committed on: 2026-09-10

### Update moz-input-color background-color token in active state (dark mode)

- Bug: [2067928](https://bugzilla.mozilla.org/show_bug.cgi?id=2067928)
- Revision: [D324778](https://phabricator.services.mozilla.com/D324778)
- Committed on: 2026-09-10

### Update the Nova disabled button opacity token to 50%

- Bug: [2063720](https://bugzilla.mozilla.org/show_bug.cgi?id=2063720)
- Revision: [D324777](https://phabricator.services.mozilla.com/D324777)
- Committed on: 2026-09-10

### Fix prettier formatting on Windows

- Bug: [2068802](https://bugzilla.mozilla.org/show_bug.cgi?id=2068802)
- Revision: [D323275](https://phabricator.services.mozilla.com/D323275)
- Committed on: 2026-09-09

### Use correct HCM styles for moz-toggle

- Bug: [2053916](https://bugzilla.mozilla.org/show_bug.cgi?id=2053916)
- Revision: [D318232](https://phabricator.services.mozilla.com/D318232)
- Committed on: 2026-09-08

### Convert urlbar context menu to use panel-list

- Bug: [2047987](https://bugzilla.mozilla.org/show_bug.cgi?id=2047987)
- Revision: [D310018](https://phabricator.services.mozilla.com/D310018)
- Committed on: 2026-09-07

### Use currentColor to set toolbarbutton backgrounds in nativeTheme

- Bug: [2069042](https://bugzilla.mozilla.org/show_bug.cgi?id=2069042)
- Revision: [D323345](https://phabricator.services.mozilla.com/D323345)
- Committed on: 2026-09-04

### Use moz-button[type="toolbar"] for tab audio button

- Bug: [2067439](https://bugzilla.mozilla.org/show_bug.cgi?id=2067439)
- Revision: [D322530](https://phabricator.services.mozilla.com/D322530)
- Committed on: 2026-09-04

### Restore Nova browserTheme --toolbarbutton-background-color-hover

- Bug: [2067398](https://bugzilla.mozilla.org/show_bug.cgi?id=2067398)
- Revision: [D322529](https://phabricator.services.mozilla.com/D322529)
- Committed on: 2026-09-04

### Alias the popup border light/dark values to --border-color-deemphasized

- Bug: [2059528](https://bugzilla.mozilla.org/show_bug.cgi?id=2059528)
- Revision: [D321051](https://phabricator.services.mozilla.com/D321051)
- Committed on: 2026-09-04

### Update padding-block for panel items in compact mode

- Bug: [2059402](https://bugzilla.mozilla.org/show_bug.cgi?id=2059402)
- Revision: [D323314](https://phabricator.services.mozilla.com/D323314)
- Committed on: 2026-09-03

### Update tab HCM styling

- Bug: [2053923](https://bugzilla.mozilla.org/show_bug.cgi?id=2053923)
- Revision: [D320311](https://phabricator.services.mozilla.com/D320311)
- Committed on: 2026-09-03

### Override color tokens that can't be imported from Figma

Figma's limitations mean that we need to override certain tokens in code. To better keep track of which tokens are being overridden, this also updates the build process to output audit files that we can reference to more easily identify tokens that need to be added or corrected in Figma.

Some tokens are moved from `tokens-shared.css` to `tokens-brand.css` and some tokens that are the same in Nova as Proton are removed, since the override isn't necessary.

- Bug: [2051263](https://bugzilla.mozilla.org/show_bug.cgi?id=2051263)
- Revision: [D320176](https://phabricator.services.mozilla.com/D320176)
- Committed on: 2026-09-03

### Update moz-input-text and -search styles

- Bug: [2057960](https://bugzilla.mozilla.org/show_bug.cgi?id=2057960)
- Revision: [D317394](https://phabricator.services.mozilla.com/D317394)
- Committed on: 2026-09-01

### update buttons in Nova native-theme mode

- Bug: [2050245](https://bugzilla.mozilla.org/show_bug.cgi?id=2050245)
- Revision: [D319291](https://phabricator.services.mozilla.com/D319291)
- Committed on: 2026-09-01

### Use paired color tokens in the urlbar box and the Report Broken Site rows

The urlbar box change is value-neutral: `--urlbar-box-text-color-active` resolves to the base text color outside Nova, and under Nova the ghost hover and active text tokens it borrows from are defined identically in both the prefers-contrast and the forced-colors branch.

The Report Broken Site rows do change: on Windows and macOS without a native theme and with Nova off, their light-mode text goes from #15141A to #000000, matching the menu rows around them, which set the same pair.

- Bug: [2067353](https://bugzilla.mozilla.org/show_bug.cgi?id=2067353)
- Revision: [D322045](https://phabricator.services.mozilla.com/D322045)
- Committed on: 2026-09-01

### update select border color

Imports `select-border-color` token from Figma and applies to moz-select
so that the default border uses the interactive gray instead of purple.

- Bug: [2065674](https://bugzilla.mozilla.org/show_bug.cgi?id=2065674)
- Revision: [D320604](https://phabricator.services.mozilla.com/D320604)
- Committed on: 2026-09-01

### Remove the primitive dimension design tokens

Every token keeps its resolved value. The panel promo gaps move onto the rem-based space scale, so they follow chrome's system-font root instead of a fixed 2px and 8px, dropping the stylelint suppressions they carried.

The Nova overrides for the item sizes and the medium icon size now repeat the brand literals, so `mach buildtokens` prunes them; about:newtab reads both from the ungated foundation layer.

Inlining the literals also exposes former dimension aliases to the stylelint autofix map, giving several raw pixel values a fix they lacked. One of them, 40px, lands on a component-specific token; bug 2067337 covers that.

- Bug: [2033008](https://bugzilla.mozilla.org/show_bug.cgi?id=2033008)
- Revision: [D321801](https://phabricator.services.mozilla.com/D321801)
- Committed on: 2026-08-28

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

### Part 1: Refactor tokens-config for maintainability

- Updates StyleDictionary to v5
- Refactors tokens config for maintainability
  - Uses ESM rather than CommonJS
  - Splits functions out into their own files, organized by platform
  - Supports nested "nova" keys for overrides
- Incidental bug fixes:
  - Fixes incorrect file name suggestions in `.tokens.css` file comments
  - Fixes an issue where `calc` could be parsed into padding/margin shorthand
  - Removes `.anonymous-content-host` from selectors that don't need it

- Bug: [2049439](https://bugzilla.mozilla.org/show_bug.cgi?id=2049439)
- Revision: [D311175](https://phabricator.services.mozilla.com/D311175)
- Committed on: 2026-08-27

### Use correct HCM colors for primary button

- Bug: [2050533](https://bugzilla.mozilla.org/show_bug.cgi?id=2050533)
- Revision: [D318514](https://phabricator.services.mozilla.com/D318514)
- Committed on: 2026-08-26

### Nest design tokens output

- Bug: [1879900](https://bugzilla.mozilla.org/show_bug.cgi?id=1879900)
- Revision: [D320325](https://phabricator.services.mozilla.com/D320325)
- Committed on: 2026-08-22

### fix --tab-group-gray for Nova dark theme

- Bug: [2058523](https://bugzilla.mozilla.org/show_bug.cgi?id=2058523)
- Revision: [D317999](https://phabricator.services.mozilla.com/D317999)
- Committed on: 2026-08-21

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

### Part 1: Sync Nova button design tokens from Figma

- Bug: [2058216](https://bugzilla.mozilla.org/show_bug.cgi?id=2058216)
- Revision: [D318362](https://phabricator.services.mozilla.com/D318362)
- Committed on: 2026-08-14

### Don't use branded toolbarbutton hover / active colors in the native theme

- Bug: [2062042](https://bugzilla.mozilla.org/show_bug.cgi?id=2062042)
- Revision: [D317326](https://phabricator.services.mozilla.com/D317326)
- Committed on: 2026-08-13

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

### Fix touch padding in the toolbar

- Bug: [2053746](https://bugzilla.mozilla.org/show_bug.cgi?id=2053746)
- Revision: [D316712](https://phabricator.services.mozilla.com/D316712)
- Committed on: 2026-08-11

### Don't dim titlebar text when inactive

- Bug: [2053068](https://bugzilla.mozilla.org/show_bug.cgi?id=2053068)
- Revision: [D316711](https://phabricator.services.mozilla.com/D316711)
- Committed on: 2026-08-11

### [nova] Use more native colors in the native theme

Remove the toolbox gradient (so that the native titlebar colors appear),
and the tab border gradient as per slack discussion.

The color: var(--toolbar-text-color) fix is drive-by but we shouldn't be
overriding backgrounds without also overriding colors.

- Bug: [2059160](https://bugzilla.mozilla.org/show_bug.cgi?id=2059160)
- Revision: [D315278](https://phabricator.services.mozilla.com/D315278)
- Committed on: 2026-08-07

### fix nova moz-toggle hover/active styles

- Bug: [2050348](https://bugzilla.mozilla.org/show_bug.cgi?id=2050348)
- Revision: [D313313](https://phabricator.services.mozilla.com/D313313)
- Committed on: 2026-07-28

### Update moz-input styles for type search

- Bug: [2041099](https://bugzilla.mozilla.org/show_bug.cgi?id=2041099)
- Revision: [D313039](https://phabricator.services.mozilla.com/D313039)
- Committed on: 2026-07-27

### improve contrast ratio for moz-toggle in light mode

- Bug: [2031429](https://bugzilla.mozilla.org/show_bug.cgi?id=2031429)
- Revision: [D312489](https://phabricator.services.mozilla.com/D312489)
- Committed on: 2026-07-24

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

### Add hero/cover image use case to moz-card

- Bug: [1873936](https://bugzilla.mozilla.org/show_bug.cgi?id=1873936)
- Revision: [D310177](https://phabricator.services.mozilla.com/D310177)
- Committed on: 2026-07-21

### Create --icon-size-xxlarge that points to --size-item-xlarge

- Bug: [1988226](https://bugzilla.mozilla.org/show_bug.cgi?id=1988226)
- Revision: [D311612](https://phabricator.services.mozilla.com/D311612)
- Committed on: 2026-07-21

### update panel-list and panel-item to match menu spec

- Bug: [1826841](https://bugzilla.mozilla.org/show_bug.cgi?id=1826841)
- Revision: [D308146](https://phabricator.services.mozilla.com/D308146)
- Committed on: 2026-07-14

### add a token for badge font-weight

- Bug: [2053185](https://bugzilla.mozilla.org/show_bug.cgi?id=2053185)
- Revision: [D311394](https://phabricator.services.mozilla.com/D311394)
- Committed on: 2026-07-09

### Make sure urlbar and tab Nova files are syncing with Figma

- Bug: [2046942](https://bugzilla.mozilla.org/show_bug.cgi?id=2046942)
- Revision: [D306443](https://phabricator.services.mozilla.com/D306443)
- Committed on: 2026-07-08

### moz-card style update

- Bug: [2027876](https://bugzilla.mozilla.org/show_bug.cgi?id=2027876)
- Revision: [D307646](https://phabricator.services.mozilla.com/D307646)
- Committed on: 2026-07-07

### Update `panelUI-shared.css` to pass use-design-tokens

- Bug: [2022986](https://bugzilla.mozilla.org/show_bug.cgi?id=2022986)
- Revision: [D302575](https://phabricator.services.mozilla.com/D302575)
- Committed on: 2026-07-07

### Use browser theme for all in-app themes

This also prevents browser-colors.css from overriding --link-color* and
--focus-outline-color overrides when using an in-app theme.

- Bug: [2048371](https://bugzilla.mozilla.org/show_bug.cgi?id=2048371)
- Revision: [D308663](https://phabricator.services.mozilla.com/D308663)
- Committed on: 2026-07-03

### Show a border on ghost moz-button in Nova prefers-contrast

- Bug: [2050983](https://bugzilla.mozilla.org/show_bug.cgi?id=2050983)
- Revision: [D309193](https://phabricator.services.mozilla.com/D309193)
- Committed on: 2026-07-03

### Part 1: Set correct exit status in design-system tests

- Bug: [2050612](https://bugzilla.mozilla.org/show_bug.cgi?id=2050612)
- Revision: [D308877](https://phabricator.services.mozilla.com/D308877)
- Committed on: 2026-07-03

### Support muted variant of moz-button

- Bug: [2029183](https://bugzilla.mozilla.org/show_bug.cgi?id=2029183)
- Revision: [D292942](https://phabricator.services.mozilla.com/D292942)
- Committed on: 2026-07-02

### info-bar style update

- Bug: [2027919](https://bugzilla.mozilla.org/show_bug.cgi?id=2027919)
- Revision: [D305373](https://phabricator.services.mozilla.com/D305373)
- Committed on: 2026-07-01

### Update --button-background-color-ghost to use ButtonFace in forced-colors mode

--button-background-color-ghost was transparent in forced-colors in both the
base and nova token layers; it should be ButtonFace so that ghost buttons and
their disabled variants have the correct surface color in HCM.

- Bug: [2036938](https://bugzilla.mozilla.org/show_bug.cgi?id=2036938)
- Revision: [D298431](https://phabricator.services.mozilla.com/D298431)
- Committed on: 2026-06-30

### fix selected color for menu items

- Bug: [2049599](https://bugzilla.mozilla.org/show_bug.cgi?id=2049599)
- Revision: [D309124](https://phabricator.services.mozilla.com/D309124)
- Committed on: 2026-06-30

### Use the Nova brand text color on chrome surfaces via nativeTheme

- Bug: [2050055](https://bugzilla.mozilla.org/show_bug.cgi?id=2050055)
- Revision: [D308538](https://phabricator.services.mozilla.com/D308538)
- Committed on: 2026-06-27

### update output from `mach buildtokens`

- Bug: [2050610](https://bugzilla.mozilla.org/show_bug.cgi?id=2050610)
- Revision: [D308848](https://phabricator.services.mozilla.com/D308848)
- Committed on: 2026-06-27

### moz-select style updates

- Bug: [2027916](https://bugzilla.mozilla.org/show_bug.cgi?id=2027916)
- Revision: [D304991](https://phabricator.services.mozilla.com/D304991)
- Committed on: 2026-06-26

### Establish heading font sizes for the browser chrome

- Bug: [1901872](https://bugzilla.mozilla.org/show_bug.cgi?id=1901872)
- Revision: [D306865](https://phabricator.services.mozilla.com/D306865)
- Committed on: 2026-06-26

### Remove shadow from selected tab in Nova

- Bug: [2049498](https://bugzilla.mozilla.org/show_bug.cgi?id=2049498)
- Revision: [D308377](https://phabricator.services.mozilla.com/D308377)
- Committed on: 2026-06-25

### Fix missing button border in Nova non-native-theme

I made the border transparent for nativeTheme previously for Nova but
using a nova-@base token is separate from the regular @base token so it
wasn't being treated correctly for the browserTheme value.

We could likely set nativeTheme in the non-Nova case instead and that
seems to fix it although it creates some duplicate transparent
definitions. For now I'm just going to fix the bug and follow-up with
whatever we want for Nova nativeTheme later.

- Bug: [2049847](https://bugzilla.mozilla.org/show_bug.cgi?id=2049847)
- Revision: [D308361](https://phabricator.services.mozilla.com/D308361)
- Committed on: 2026-06-24

### Implement a segmented control component

- Bug: [2043708](https://bugzilla.mozilla.org/show_bug.cgi?id=2043708)
- Revision: [D307011](https://phabricator.services.mozilla.com/D307011)
- Committed on: 2026-06-24

### Evolve border radius scale

- Bug: [2044205](https://bugzilla.mozilla.org/show_bug.cgi?id=2044205)
- Revision: [D303952](https://phabricator.services.mozilla.com/D303952)
- Committed on: 2026-06-23

### moz-button style updates

- Bug: [2027874](https://bugzilla.mozilla.org/show_bug.cgi?id=2027874)
- Revision: [D303823](https://phabricator.services.mozilla.com/D303823)
- Committed on: 2026-06-23

### Preserve color token logic lost during Nova Figma import

The Figma importer overwrites each Nova token value with the flat
{light, dark, forcedColors} form Figma exports, dropping the platform
structure the base tokens deliberately rely on: the brand/platform
surface split, currentColor as the platform default, color-mix()
derivations, and the prefers-contrast treatments. This regressed native
and webextension theme integration as well as high-contrast handling for
in-content surfaces.

Teach the importer to keep this structure:

 - Add text/color/deemphasized, text/color/disabled and
   panel/separator/color to FIGMA_IGNORES so they fall back to the base
   color-mix(... currentColor ...) values instead of hardcoded rgba pairs
   (same approach already used for focus/outline). For the panel
   separator this also restores the prefers-contrast treatment; its
   forced-colors value is kept by adding it to the base panel token.
 - Add NOVA_STRUCTURAL_OVERRIDES for text/color, text/color/error and
   text/color/accent/primary/selected, which need Nova-specific colors
   wrapped in the base structure. The importer emits these verbatim and
   consumes the matching Figma variables so they survive a re-import.

Make the self-contained newtab token generator brand-aware (read the
brand surface, falling back to shared) so the now surface-split
text-color and accent tokens are still emitted for the newtab's Nova
experience, while deemphasized/disabled (and the panel separator)
correctly inherit from the base toolkit CSS it already loads via
tokens-brand.css.

- Bug: [2031765](https://bugzilla.mozilla.org/show_bug.cgi?id=2031765)
- Revision: [D306133](https://phabricator.services.mozilla.com/D306133)
- Committed on: 2026-06-22

### Panel background and text colors shouldn't be Field / FieldText in HCM

- Bug: [2048720](https://bugzilla.mozilla.org/show_bug.cgi?id=2048720)
- Revision: [D307626](https://phabricator.services.mozilla.com/D307626)
- Committed on: 2026-06-20

### Test all built design tokens are current

- Bug: [2046614](https://bugzilla.mozilla.org/show_bug.cgi?id=2046614)
- Revision: [D306335](https://phabricator.services.mozilla.com/D306335)
- Committed on: 2026-06-18

### Set better dark mode aware default panel border color

- Bug: [2048567](https://bugzilla.mozilla.org/show_bug.cgi?id=2048567)
- Revision: [D307500](https://phabricator.services.mozilla.com/D307500)
- Committed on: 2026-06-18

### Part 2: Refactor color tokens with nativeTheme

This adds some nativeTheme values for Nova since those were looking a
little wonky with the other Figma changes.

- Bug: [2045752](https://bugzilla.mozilla.org/show_bug.cgi?id=2045752)
- Revision: [D306336](https://phabricator.services.mozilla.com/D306336)
- Committed on: 2026-06-18

### Part 1: Ensure brand overrides browser-theme design tokens

- Bug: [2045752](https://bugzilla.mozilla.org/show_bug.cgi?id=2045752)
- Revision: [D305457](https://phabricator.services.mozilla.com/D305457)
- Committed on: 2026-06-18

### `moz-badge` style update

- Bug: [2027920](https://bugzilla.mozilla.org/show_bug.cgi?id=2027920)
- Revision: [D305936](https://phabricator.services.mozilla.com/D305936)
- Committed on: 2026-06-17

### Add selected tokens for menus

- Bug: [2011528](https://bugzilla.mozilla.org/show_bug.cgi?id=2011528)
- Revision: [D306542](https://phabricator.services.mozilla.com/D306542)
- Committed on: 2026-06-17

### moz-page-nav updated styling

- Bug: [2027912](https://bugzilla.mozilla.org/show_bug.cgi?id=2027912)
- Revision: [D304568](https://phabricator.services.mozilla.com/D304568)
- Committed on: 2026-06-16

### Nova styles for application menu

- switched to moz-button for sign in
- the "zap" gradient under the account menu item is different
- new colored box with new styling for update message and the "switching to a new device" menu item under "Help"

You can see these changes by visiting the application menu, and navigating to Help for the last point

- Bug: [2023763](https://bugzilla.mozilla.org/show_bug.cgi?id=2023763)
- Revision: [D303488](https://phabricator.services.mozilla.com/D303488)
- Committed on: 2026-06-15

### Use background-clip: border-area to implement the selected tab border gradient

- Bug: [2046822](https://bugzilla.mozilla.org/show_bug.cgi?id=2046822)
- Revision: [D306198](https://phabricator.services.mozilla.com/D306198)
- Committed on: 2026-06-12

### Rename --color-gray-05 to --color-gray-0

- Bug: [2008877](https://bugzilla.mozilla.org/show_bug.cgi?id=2008877)
- Revision: [D279809](https://phabricator.services.mozilla.com/D279809)
- Committed on: 2026-06-12

### `moz-toggle` style update

- Bug: [2027917](https://bugzilla.mozilla.org/show_bug.cgi?id=2027917)
- Revision: [D305001](https://phabricator.services.mozilla.com/D305001)
- Committed on: 2026-06-12

### Part 3: Ignore deleted Figma variables when importing

- Bug: [2046097](https://bugzilla.mozilla.org/show_bug.cgi?id=2046097)
- Revision: [D305680](https://phabricator.services.mozilla.com/D305680)
- Committed on: 2026-06-10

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

### Import panel-menuitem tokens from Figma

This also fixes an AI Window alias of icon/color/accent/primary/desaturated
that was using the old color/purple/desaturated value.

- Bug: [2045881](https://bugzilla.mozilla.org/show_bug.cgi?id=2045881)
- Revision: [D305378](https://phabricator.services.mozilla.com/D305378)
- Committed on: 2026-06-10

### `moz-input-color` style update

- Bug: [2027908](https://bugzilla.mozilla.org/show_bug.cgi?id=2027908)
- Revision: [D304355](https://phabricator.services.mozilla.com/D304355)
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

### Nova toolbar visual updates

- updates toolbox back ground to have a gradient on system, light and dark themes
- adds separator to bookmarks bar

- Bug: [2027859](https://bugzilla.mozilla.org/show_bug.cgi?id=2027859)
- Revision: [D302057](https://phabricator.services.mozilla.com/D302057)
- Committed on: 2026-06-03

### Update Nova overrides from Figma

- Bug: [2041736](https://bugzilla.mozilla.org/show_bug.cgi?id=2041736)
- Revision: [D302104](https://phabricator.services.mozilla.com/D302104)
- Committed on: 2026-06-02

### Build Nova override design tokens by default

- Bug: [2041736](https://bugzilla.mozilla.org/show_bug.cgi?id=2041736)
- Revision: [D302103](https://phabricator.services.mozilla.com/D302103)
- Committed on: 2026-06-02

### moz-checkbox style updates

- Bug: [2027889](https://bugzilla.mozilla.org/show_bug.cgi?id=2027889)
- Revision: [D301099](https://phabricator.services.mozilla.com/D301099)
- Committed on: 2026-06-01

### fix unscrollable dead space at the top of about:preferences

- Bug: [2034924](https://bugzilla.mozilla.org/show_bug.cgi?id=2034924)
- Revision: [D303100](https://phabricator.services.mozilla.com/D303100)
- Committed on: 2026-05-29

### Set nativeTheme values for Nova design tokens

This causes the value from Figma to be set for the browser theme when
necessary. We could potentially avoid some duplication by instead doing
this at CSS export time.

- Bug: [2041836](https://bugzilla.mozilla.org/show_bug.cgi?id=2041836)
- Revision: [D302168](https://phabricator.services.mozilla.com/D302168)
- Committed on: 2026-05-28

### moz-message-bar style update

- Bug: [2027910](https://bugzilla.mozilla.org/show_bug.cgi?id=2027910)
- Revision: [D299430](https://phabricator.services.mozilla.com/D299430)
- Committed on: 2026-05-27

### Create a moz-button variant to replace toolbarbutton.subviewbutton elements

- Bug: [2024711](https://bugzilla.mozilla.org/show_bug.cgi?id=2024711)
- Revision: [D297725](https://phabricator.services.mozilla.com/D297725)
- Committed on: 2026-05-27

### Remove remaining `stylelint-disable-next-line media-query-no-invalid` from tokens

- Bug: [2042704](https://bugzilla.mozilla.org/show_bug.cgi?id=2042704)
- Revision: [D302735](https://phabricator.services.mozilla.com/D302735)
- Committed on: 2026-05-27

### Update the tab border in dark mode for Nova

- Bug: [2041363](https://bugzilla.mozilla.org/show_bug.cgi?id=2041363)
- Revision: [D301807](https://phabricator.services.mozilla.com/D301807)
- Committed on: 2026-05-22

### Support a moz-button variant for .toolbarbutton-1

- Bug: [2026661](https://bugzilla.mozilla.org/show_bug.cgi?id=2026661)
- Revision: [D298593](https://phabricator.services.mozilla.com/D298593)
- Committed on: 2026-05-21

### Convert urlbar design tokens to json

- Bug: [2017983](https://bugzilla.mozilla.org/show_bug.cgi?id=2017983)
- Revision: [D293935](https://phabricator.services.mozilla.com/D293935)
- Committed on: 2026-05-21

### Convert moz-input variables into JSON design tokens

- Bug: [2029186](https://bugzilla.mozilla.org/show_bug.cgi?id=2029186)
- Revision: [D294276](https://phabricator.services.mozilla.com/D294276)
- Committed on: 2026-05-21

### update toolbarbutton.css so it passes uses-design-tokens

- Bug: [2022982](https://bugzilla.mozilla.org/show_bug.cgi?id=2022982)
- Revision: [D297886](https://phabricator.services.mozilla.com/D297886)
- Committed on: 2026-05-20

### Update --link-color-visited to use VisitedText in forced-colors mode

- Bug: [2037251](https://bugzilla.mozilla.org/show_bug.cgi?id=2037251)
- Revision: [D298692](https://phabricator.services.mozilla.com/D298692)
- Committed on: 2026-05-15

### Convert moz-card variables into JSON design tokens

- Bug: [2029185](https://bugzilla.mozilla.org/show_bug.cgi?id=2029185)
- Revision: [D293181](https://phabricator.services.mozilla.com/D293181)
- Committed on: 2026-05-11

### Newtab fix talos regression around nova tokens switcher

- Bug: [2038604](https://bugzilla.mozilla.org/show_bug.cgi?id=2038604)
- Revision: [D299727](https://phabricator.services.mozilla.com/D299727)
- Committed on: 2026-05-11

### Nova tab group label styles in tab strip

- Tab group labels have a different shape and no border
- Use new group color tokens from bug 2023691 as needed
- Overflow counter for collapsed-group-with-active-tab is restyled
- Vertical tab strip size and placement of tab group label and tab group line has different rules than before
- tab group line size/spacing within the tab strip
- tab-tab spacing, tab-group spacing, group-tab spacing, etc. should follow spec
- keyboard focus ring when group label is keyboard-selected
- color effects when dragging tabs to create a tab group or drop a tab into a collapsed tab group
- updated yellows and grays to reflect figma
- changed "content" to "text"

- Bug: [2023692](https://bugzilla.mozilla.org/show_bug.cgi?id=2023692)
- Revision: [D297507](https://phabricator.services.mozilla.com/D297507)
- Committed on: 2026-05-11

### Nova tab group color token updates

- Bug: [2023691](https://bugzilla.mozilla.org/show_bug.cgi?id=2023691)
- Revision: [D297121](https://phabricator.services.mozilla.com/D297121)
- Committed on: 2026-05-11

### Nova tab strip visual updates

- Bug: [2023619](https://bugzilla.mozilla.org/show_bug.cgi?id=2023619)
- Revision: [D295888](https://phabricator.services.mozilla.com/D295888)
- Committed on: 2026-05-07

### Part 2: Import and build Nova design tokens

- Bug: [2034198](https://bugzilla.mozilla.org/show_bug.cgi?id=2034198)
- Revision: [D296439](https://phabricator.services.mozilla.com/D296439)
- Committed on: 2026-05-06

### Part 1: Update design tokens import code for Nova sync

- Bug: [2034198](https://bugzilla.mozilla.org/show_bug.cgi?id=2034198)
- Revision: [D295918](https://phabricator.services.mozilla.com/D295918)
- Committed on: 2026-05-06

### Convert panel variables to design tokens

- Bug: [2017979](https://bugzilla.mozilla.org/show_bug.cgi?id=2017979)
- Revision: [D294583](https://phabricator.services.mozilla.com/D294583)
- Committed on: 2026-05-05

### Convert moz-select variables into JSON design tokens

- Bug: [2029192](https://bugzilla.mozilla.org/show_bug.cgi?id=2029192)
- Revision: [D295381](https://phabricator.services.mozilla.com/D295381)
- Committed on: 2026-05-04

### rename toolbar tokens

- renames toolbar, toolbarbutton, toolbox tokens for consistent formatting with other design tokens
- updates usage of renamed css tokens

- Bug: [2034495](https://bugzilla.mozilla.org/show_bug.cgi?id=2034495)
- Revision: [D296734](https://phabricator.services.mozilla.com/D296734)
- Committed on: 2026-05-04

### Newtab nova changed tokens generated file selector

- Bug: [2036352](https://bugzilla.mozilla.org/show_bug.cgi?id=2036352)
- Revision: [D297864](https://phabricator.services.mozilla.com/D297864)
- Committed on: 2026-05-01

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

### convert toolbar tokens to json

- Converts toolbar / toolbox tokens to json from css in design system
- Adds support for `nativeTheme` override in token json files

- Bug: [2017970](https://bugzilla.mozilla.org/show_bug.cgi?id=2017970)
- Revision: [D285627](https://phabricator.services.mozilla.com/D285627)
- Committed on: 2026-04-24

### Convert moz-visual-picker-item variables into JSON design tokens

- Bug: [2029193](https://bugzilla.mozilla.org/show_bug.cgi?id=2029193)
- Revision: [D295389](https://phabricator.services.mozilla.com/D295389)
- Committed on: 2026-04-24

### Convert moz-reorderable-list variables into JSON design tokens

- Bug: [2029191](https://bugzilla.mozilla.org/show_bug.cgi?id=2029191)
- Revision: [D295329](https://phabricator.services.mozilla.com/D295329)
- Committed on: 2026-04-23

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

### Update popup.css so it passes use-design-tokens

- Bug: [2022979](https://bugzilla.mozilla.org/show_bug.cgi?id=2022979)
- Revision: [D291289](https://phabricator.services.mozilla.com/D291289)
- Committed on: 2026-04-15

### Use global Nova pref for design tokens

- Bug: [2030142](https://bugzilla.mozilla.org/show_bug.cgi?id=2030142)
- Revision: [D292567](https://phabricator.services.mozilla.com/D292567)
- Committed on: 2026-04-14

### Add Nova token overrides SCSS partial

Adds `nova/_tokens.scss` to provide the Nova design token overrides (color palettes, semantic tokens, and forced-colors overrides) that are gated behind `browser.design-tokens.nova` in the toolkit's tokens-shared.css (Bug 2021477).

The `browser.design-tokens.nova` pref will not be enabled when HNT ships its Nova experience via `browser.newtabpage.activity-stream.nova.enabled`. Additionally, the newtab extension can train-hop independently of Firefox releases, so it cannot rely on toolkit CSS behind a pref gate. This file makes nova/activity-stream.css fully self-contained.

`nova/_tokens.scss` is auto-generated from `*.nova.tokens.json` source files by StyleDictionary. To regenerate it after token changes, run `mach buildtokens`. The generation config lives in `toolkit/themes/shared/design-system/config/tokens-config.js`.

Remove this file when `browser.nova.enabled` unifies both prefs and reaches Release (target: Firefox 155).

- Bug: [2031673](https://bugzilla.mozilla.org/show_bug.cgi?id=2031673)
- Revision: [D294171](https://phabricator.services.mozilla.com/D294171)
- Committed on: 2026-04-14

### Convert moz-message-bar variables into JSON design tokens

- Bug: [2029188](https://bugzilla.mozilla.org/show_bug.cgi?id=2029188)
- Revision: [D292502](https://phabricator.services.mozilla.com/D292502)
- Committed on: 2026-04-13

### Update common-shared.css so it passes use-design-tokens

- Bug: [2022975](https://bugzilla.mozilla.org/show_bug.cgi?id=2022975)
- Revision: [D289319](https://phabricator.services.mozilla.com/D289319)
- Committed on: 2026-04-13

### Rename `--arrowpanel-*` variables to `--panel-*`, consolidate with `--panel-*` variables in `popup.css`

- Bug: [2019097](https://bugzilla.mozilla.org/show_bug.cgi?id=2019097)
- Revision: [D285906](https://phabricator.services.mozilla.com/D285906)
- Committed on: 2026-04-10

### Extract urlbar variables to `urlbar.css`

- Bug: [2008598](https://bugzilla.mozilla.org/show_bug.cgi?id=2008598)
- Revision: [D280710](https://phabricator.services.mozilla.com/D280710)
- Committed on: 2026-04-06

### UI polish pass for Settings Redesign

- Bug: [2011984](https://bugzilla.mozilla.org/show_bug.cgi?id=2011984)
- Revision: [D280122](https://phabricator.services.mozilla.com/D280122)
- Committed on: 2026-04-05

### include all nova tokens in css output

Normalize token names before section matching, so nova overrides for multi-word categories
(e.g. background-color, text-color) are included in tokens-shared.css

- Bug: [2028209](https://bugzilla.mozilla.org/show_bug.cgi?id=2028209)
- Revision: [D291276](https://phabricator.services.mozilla.com/D291276)
- Committed on: 2026-04-03

### extract tab tokens for use in design system

- Extracts tab variables into json token config to be used with style dictionary
- Imports tab tokens into browser-shared.css
- Updates token config to support configurable sources for token files
- Adds support for token files under browser/themes/shared

- Bug: [1988809](https://bugzilla.mozilla.org/show_bug.cgi?id=1988809)
- Revision: [D282023](https://phabricator.services.mozilla.com/D282023)
- Committed on: 2026-04-02

### Match moz-badge to the design system

Also create a badge/border/radius token to handle the Nova change.

- Bug: [2019762](https://bugzilla.mozilla.org/show_bug.cgi?id=2019762)
- Revision: [D289318](https://phabricator.services.mozilla.com/D289318)
- Committed on: 2026-03-31

### Split component tokens out into their own CSS files

- Bug: [2017174](https://bugzilla.mozilla.org/show_bug.cgi?id=2017174)
- Revision: [D283745](https://phabricator.services.mozilla.com/D283745)
- Committed on: 2026-03-25

### Import Nova token overrides from figma

- Bug: [2021477](https://bugzilla.mozilla.org/show_bug.cgi?id=2021477)
- Revision: [D286403](https://phabricator.services.mozilla.com/D286403)
- Committed on: 2026-03-20

### Rename design tokens for consistency

- Bug: [2013342](https://bugzilla.mozilla.org/show_bug.cgi?id=2013342)
- Revision: [D281464](https://phabricator.services.mozilla.com/D281464)
- Committed on: 2026-03-18

### Support Nova overrides for design tokens

- Bug: [2015129](https://bugzilla.mozilla.org/show_bug.cgi?id=2015129)
- Revision: [D282483](https://phabricator.services.mozilla.com/D282483)
- Committed on: 2026-03-17

### Rename --outline-color-error to --border-color-error

- Bug: [2017717](https://bugzilla.mozilla.org/show_bug.cgi?id=2017717)
- Revision: [D284104](https://phabricator.services.mozilla.com/D284104)
- Committed on: 2026-03-13

### Categorize card, popup, and tab tokens as component tokens

- Bug: [2013342](https://bugzilla.mozilla.org/show_bug.cgi?id=2013342)
- Revision: [D283723](https://phabricator.services.mozilla.com/D283723)
- Committed on: 2026-03-13

### Rename heading font tokens to be consistent with base font tokens

- Bug: [2013342](https://bugzilla.mozilla.org/show_bug.cgi?id=2013342)
- Revision: [D281466](https://phabricator.services.mozilla.com/D281466)
- Committed on: 2026-03-11

### Fix tokens-config Windows compatibility and minor edge cases

- Bug: [2019728](https://bugzilla.mozilla.org/show_bug.cgi?id=2019728)
- Revision: [D285094](https://phabricator.services.mozilla.com/D285094)
- Committed on: 2026-03-09

### Restructure design tokens into component JSON files

- Bug: [2012532](https://bugzilla.mozilla.org/show_bug.cgi?id=2012532)
- Revision: [D280671](https://phabricator.services.mozilla.com/D280671)
- Committed on: 2026-02-23

### Extract panel variables to `panels.css`

- Bug: [1988296](https://bugzilla.mozilla.org/show_bug.cgi?id=1988296)
- Revision: [D278608](https://phabricator.services.mozilla.com/D278608)
- Committed on: 2026-02-20

### Extract toolbox variables to `toolbar.css`

- Bug: [2009061](https://bugzilla.mozilla.org/show_bug.cgi?id=2009061)
- Revision: [D283815](https://phabricator.services.mozilla.com/D283815)
- Committed on: 2026-02-19

### Add image and layout size tokens

- Bug: [1988871](https://bugzilla.mozilla.org/show_bug.cgi?id=1988871)
- Revision: [D280448](https://phabricator.services.mozilla.com/D280448)
- Committed on: 2026-02-13

### Add scale for absolute/relative dimension tokens

- Bug: [2005767](https://bugzilla.mozilla.org/show_bug.cgi?id=2005767)
- Revision: [D280318](https://phabricator.services.mozilla.com/D280318)
- Committed on: 2026-02-13

### update toolbar tokens to use underlying design tokens

- Bug: [2003084](https://bugzilla.mozilla.org/show_bug.cgi?id=2003084)
- Revision: [D280464](https://phabricator.services.mozilla.com/D280464)
- Committed on: 2026-02-06

### Tokens need to be created for menus

- Bug: [1998564](https://bugzilla.mozilla.org/show_bug.cgi?id=1998564)
- Revision: [D278552](https://phabricator.services.mozilla.com/D278552)
- Committed on: 2026-01-26

### Add "new" variant to moz-badge

- Bug: [1987750](https://bugzilla.mozilla.org/show_bug.cgi?id=1987750)
- Revision: [D279449](https://phabricator.services.mozilla.com/D279449)
- Committed on: 2026-01-24

### move toolbarbutton variables to design system

- Consolidates toolbarbutton-* CSS custom properties from multiple files into a single file.
- This is a first step to move the toolbar button variables to the design system.
- Ultimately the goal is to maintain these variables in their own json file.

- Bug: [2003084](https://bugzilla.mozilla.org/show_bug.cgi?id=2003084)
- Revision: [D278531](https://phabricator.services.mozilla.com/D278531)
- Committed on: 2026-01-23

### add table design tokens to tokens config

- Bug: [2010644](https://bugzilla.mozilla.org/show_bug.cgi?id=2010644)
- Revision: [D279195](https://phabricator.services.mozilla.com/D279195)
- Committed on: 2026-01-21

### remove superfluous eslint-env annotations from toolkit

- Bug: [1967204](https://bugzilla.mozilla.org/show_bug.cgi?id=1967204)
- Revision: [D279315](https://phabricator.services.mozilla.com/D279315)
- Committed on: 2026-01-21

### Part 2: Trim leading on moz-fieldsets with headings

- Bug: [1997198](https://bugzilla.mozilla.org/show_bug.cgi?id=1997198)
- Revision: [D275336](https://phabricator.services.mozilla.com/D275336)
- Committed on: 2026-01-15

### Replace hardcoded var() with token references in design tokens

- Bug: [2010057](https://bugzilla.mozilla.org/show_bug.cgi?id=2010057)
- Revision: [D278833](https://phabricator.services.mozilla.com/D278833)
- Committed on: 2026-01-14

### Adjust percentage of --background-color-box-info -

- Bug: [2009462](https://bugzilla.mozilla.org/show_bug.cgi?id=2009462)
- Revision: [D278530](https://phabricator.services.mozilla.com/D278530)
- Committed on: 2026-01-13

### replace existing `--in-content-table-*` variables with new design tokens

- Bug: [1985429](https://bugzilla.mozilla.org/show_bug.cgi?id=1985429)
- Revision: [D272600](https://phabricator.services.mozilla.com/D272600)
- Committed on: 2026-01-13

### Replace --in-content-item variables with new tokens

- Bug: [1993105](https://bugzilla.mozilla.org/show_bug.cgi?id=1993105)
- Revision: [D274790](https://phabricator.services.mozilla.com/D274790)
- Committed on: 2026-01-06

### Add black/white alpha color tokens

- Bug: [1993105](https://bugzilla.mozilla.org/show_bug.cgi?id=1993105)
- Revision: [D275100](https://phabricator.services.mozilla.com/D275100)
- Committed on: 2026-01-05

### Update "High contrast mode" section in the Design Tokens storybook doc

- Bug: [1997152](https://bugzilla.mozilla.org/show_bug.cgi?id=1997152)
- Revision: [D272334](https://phabricator.services.mozilla.com/D272334)
- Committed on: 2025-12-12

### Part 1: Add token for border-color-selected

- Bug: [1988865](https://bugzilla.mozilla.org/show_bug.cgi?id=1988865)
- Revision: [D269440](https://phabricator.services.mozilla.com/D269440)
- Committed on: 2025-11-19

### replace usage of white/black backgrounds

Update incorrect usage of black/white background values with appropriate keywords.

- Bug: [1988869](https://bugzilla.mozilla.org/show_bug.cgi?id=1988869)
- Revision: [D270694](https://phabricator.services.mozilla.com/D270694)
- Committed on: 2025-11-18

### Allow link colors, black, and white for text-color linting rule

- Bug: [1988873](https://bugzilla.mozilla.org/show_bug.cgi?id=1988873)
- Revision: [D270394](https://phabricator.services.mozilla.com/D270394)
- Committed on: 2025-11-13

### Part 4: move storybook files into dedicated directory

- Bug: [1994080](https://bugzilla.mozilla.org/show_bug.cgi?id=1994080)
- Revision: [D271588](https://phabricator.services.mozilla.com/D271588)
- Committed on: 2025-11-11

### Part 3: build design token artifact files into dedicated directory

- Bug: [1994080](https://bugzilla.mozilla.org/show_bug.cgi?id=1994080)
- Revision: [D271587](https://phabricator.services.mozilla.com/D271587)
- Committed on: 2025-11-11

### Part 2: move design token source files into dedicated directory

- Bug: [1994080](https://bugzilla.mozilla.org/show_bug.cgi?id=1994080)
- Revision: [D271586](https://phabricator.services.mozilla.com/D271586)
- Committed on: 2025-11-11

### Part 1: move design token config files into dedicated directory

- Bug: [1994080](https://bugzilla.mozilla.org/show_bug.cgi?id=1994080)
- Revision: [D271585](https://phabricator.services.mozilla.com/D271585)
- Committed on: 2025-11-11

### Rename --font-weight-bold to --font-weight-semibold, and add more options to stylelint rule use-font-weight-tokens for handling font weights

- Add semibold font-weight token for 600
- Update --font-weight-bold usage to --font-weight-semibold
- Update font-weight stylelint autofix rules to normalize usage

- Bug: [1988870](https://bugzilla.mozilla.org/show_bug.cgi?id=1988870)
- Revision: [D269100](https://phabricator.services.mozilla.com/D269100)
- Committed on: 2025-10-27

### Add selected accent color tokens

- Bug: [1994847](https://bugzilla.mozilla.org/show_bug.cgi?id=1994847)
- Revision: [D268957](https://phabricator.services.mozilla.com/D268957)
- Committed on: 2025-10-20

### add font-size-xxxlarge design token

- Bug: [1961988](https://bugzilla.mozilla.org/show_bug.cgi?id=1961988)
- Revision: [D265794](https://phabricator.services.mozilla.com/D265794)
- Committed on: 2025-09-25

### split heading tokens into font-size and font-weight collections for tokens-table

- Bug: [1984178](https://bugzilla.mozilla.org/show_bug.cgi?id=1984178)
- Revision: [D265896](https://phabricator.services.mozilla.com/D265896)
- Committed on: 2025-09-24

### Bump up the corner radius for buttons, dropdowns, and text inputs

- Bug: [1965867](https://bugzilla.mozilla.org/show_bug.cgi?id=1965867)
- Revision: [D265460](https://phabricator.services.mozilla.com/D265460)
- Committed on: 2025-09-22

### moz-button should support a selected state

- Bug: [1912985](https://bugzilla.mozilla.org/show_bug.cgi?id=1912985)
- Revision: [D264704](https://phabricator.services.mozilla.com/D264704)
- Committed on: 2025-09-19

### add xsmall border-radius design tokens and update large token value

- adds xsmall border-radius design token (2px)
- updates large token value from 12px to 16px

- Bug: [1979120](https://bugzilla.mozilla.org/show_bug.cgi?id=1979120)
- Revision: [D263726](https://phabricator.services.mozilla.com/D263726)
- Committed on: 2025-09-09

### Add new --box-info-background token and apply

Added
* --box-info-background
* --promo-background-color

Removed
* --in-content-box-info-background

Fixed
* moz-promo headings default to an accessible color
* Table Row tokens use appropriate rgba values

- Bug: [1941004](https://bugzilla.mozilla.org/show_bug.cgi?id=1941004)
- Revision: [D263167](https://phabricator.services.mozilla.com/D263167)
- Committed on: 2025-09-05

### rename storybook tokens for reuse

Renames tokens-storybook.mjs to tokens-table.mjs and updates usage.
This work is a prerequisite for upcoming work to create custom style lint rules.

- Bug: [1979109](https://bugzilla.mozilla.org/show_bug.cgi?id=1979109)
- Revision: [D260203](https://phabricator.services.mozilla.com/D260203)
- Committed on: 2025-08-12

### Add remaining size tokens

This patch recognizes extra patterns for values assigned to size dimensions (height and width)

Adds:
- `--size-item-xsmall: 12px`
- `--size-item-xlarge: 48px`

Changes:
- `--icon-size-xsmall: var(--size-item-xsmall)`
- `--icon-size-large: var(--size-item-medium)`

- Bug: [1890385](https://bugzilla.mozilla.org/show_bug.cgi?id=1890385)
- Revision: [D257870](https://phabricator.services.mozilla.com/D257870)
- Committed on: 2025-08-05

### rename default icon-size token

Renames icon-size-default token to icon-size and updates all usage.

- Bug: [1936927](https://bugzilla.mozilla.org/show_bug.cgi?id=1936927)
- Revision: [D258469](https://phabricator.services.mozilla.com/D258469)
- Committed on: 2025-07-31

### Separate `--border-color` into brand and platform and improve its contrast

Changed
* `--border-color` to color/gray/70 on dark, and currentColor in platform

- Bug: [1979803](https://bugzilla.mozilla.org/show_bug.cgi?id=1979803)
- Revision: [D259291](https://phabricator.services.mozilla.com/D259291)
- Committed on: 2025-07-31

### Use border token in Page Nav

Changed
* `--border-color` to use Gray 50 instead of the hex value
* Page Nav widget to use the now accurate `--border-color` token, also improves dark mode

- Bug: [1934700](https://bugzilla.mozilla.org/show_bug.cgi?id=1934700)
- Revision: [D258715](https://phabricator.services.mozilla.com/D258715)
- Committed on: 2025-07-31

### Remove `--input-space-block` token

- Bug: [1908535](https://bugzilla.mozilla.org/show_bug.cgi?id=1908535)
- Revision: [D258464](https://phabricator.services.mozilla.com/D258464)
- Committed on: 2025-07-24

### Implement initial functionality of trust panel

- Bug: [1967512](https://bugzilla.mozilla.org/show_bug.cgi?id=1967512)
- Revision: [D250274](https://phabricator.services.mozilla.com/D250274)
- Committed on: 2025-07-18

### add a filter to the tokens table

- Bug: [1889761](https://bugzilla.mozilla.org/show_bug.cgi?id=1889761)
- Revision: [D253182](https://phabricator.services.mozilla.com/D253182)
- Committed on: 2025-07-15

### Part 2: Design tokens for heading font size/weight

This also updates the Preferences styles to overwrite the design tokens
rather than h1/h2 on the page directly. The heading levels in
Preferences are currently one level higher than they should be, so the
font size was being reduced.

This change now affects headings within the Shadow DOM on the
Preferences page.

- Bug: [1976083](https://bugzilla.mozilla.org/show_bug.cgi?id=1976083)
- Revision: [D256347](https://phabricator.services.mozilla.com/D256347)
- Committed on: 2025-07-08

### Add --icon-size-xsmall and --size-item-xsmall tokens

- Bug: [1972885](https://bugzilla.mozilla.org/show_bug.cgi?id=1972885)
- Revision: [D254274](https://phabricator.services.mozilla.com/D254274)
- Committed on: 2025-06-23

### Add xsmall font size typography design token

- Bug: [1967816](https://bugzilla.mozilla.org/show_bug.cgi?id=1967816)
- Revision: [D250810](https://phabricator.services.mozilla.com/D250810)
- Committed on: 2025-06-16

### Make it possible to have surface specific token comments

- Bug: [1970221](https://bugzilla.mozilla.org/show_bug.cgi?id=1970221)
- Revision: [D252394](https://phabricator.services.mozilla.com/D252394)
- Committed on: 2025-06-06

### Part 1: Add a --border-radius-large token

- Bug: [1964501](https://bugzilla.mozilla.org/show_bug.cgi?id=1964501)
- Revision: [D251039](https://phabricator.services.mozilla.com/D251039)
- Committed on: 2025-05-29

### Format recomp CSS files with Prettier

- Bug: [1606785](https://bugzilla.mozilla.org/show_bug.cgi?id=1606785)
- Revision: [D249173](https://phabricator.services.mozilla.com/D249173)
- Committed on: 2025-05-28

### clean up shopping in storybook

- Bug: [1964844](https://bugzilla.mozilla.org/show_bug.cgi?id=1964844)
- Revision: [D248313](https://phabricator.services.mozilla.com/D248313)
- Committed on: 2025-05-22

### Update --border-color token, add --border-color-transparent

We update the --border-color token to use #CFCFD8 in light mode,
forced-colors mode. At the same time, we changed the name of the
previous border color token to --border-color-transparent.

By utilizing the --border-color-transparent token, we can ensure that
borders do not appear around certain UI elements until the user requests
higher contrast or forced colors.

- Bug: [1946790](https://bugzilla.mozilla.org/show_bug.cgi?id=1946790)
- Revision: [D248362](https://phabricator.services.mozilla.com/D248362)
- Committed on: 2025-05-20

### Improve Increase Contrast/HCM styling of moz-page-nav

- Bug: [1933320](https://bugzilla.mozilla.org/show_bug.cgi?id=1933320)
- Revision: [D249138](https://phabricator.services.mozilla.com/D249138)
- Committed on: 2025-05-19

### make icon color tokens slightly lighter

- Bug: [1854703](https://bugzilla.mozilla.org/show_bug.cgi?id=1854703)
- Revision: [D249130](https://phabricator.services.mozilla.com/D249130)
- Committed on: 2025-05-15

### Switch the --size-item-medium token to 24px from 28px

- Bug: [1940336](https://bugzilla.mozilla.org/show_bug.cgi?id=1940336)
- Revision: [D247837](https://phabricator.services.mozilla.com/D247837)
- Committed on: 2025-05-15

### Replace searchfield-cancel with close-12 icon

Replaces the searchfield-cancel icon with the close-12 icon so that we
can style the background-color of the icon as needed.

Since we need close-12.svg to be content accessible, I needed to move
the icon to layout/style/res and add it as a content accessible file.
This resulted in replacing the existing uses of
chrome://global/skin/icons/close-12.svg with the new resource URL,
resource://content-accessible/close-12.svg.

- Bug: [1936648](https://bugzilla.mozilla.org/show_bug.cgi?id=1936648)
- Revision: [D243564](https://phabricator.services.mozilla.com/D243564)
- Committed on: 2025-05-01

### Fix number conversion issues in Figma token export

- Bug: [1961002](https://bugzilla.mozilla.org/show_bug.cgi?id=1961002)
- Revision: [D245793](https://phabricator.services.mozilla.com/D245793)
- Committed on: 2025-04-23

### revert to LinkText for links in the chrome to fix Ubuntu contrast issues

- Bug: [1961046](https://bugzilla.mozilla.org/show_bug.cgi?id=1961046)
- Revision: [D245989](https://phabricator.services.mozilla.com/D245989)
- Committed on: 2025-04-22

### Improve contrast between active tab and tabstrip

- Bug: [1954490](https://bugzilla.mozilla.org/show_bug.cgi?id=1954490)
- Revision: [D243454](https://phabricator.services.mozilla.com/D243454)
- Committed on: 2025-04-17

### Updated Figma token export to contain more types and references

- Bug: [1957722](https://bugzilla.mozilla.org/show_bug.cgi?id=1957722)
- Revision: [D244761](https://phabricator.services.mozilla.com/D244761)
- Committed on: 2025-04-10

### Improve our existing color palette

The new palette makes use of oklch(), a modern function based on cielab color space.
Oklch has bigger gamut support, while being a perceptual and uniform space - easier to create a system with colors that step down evenly.

While oklch gets us pretty far, you will notice if you look close though that all color groups don't follow the same exact lightness and chroma values to a T. I lightly tweaked some color families based on how colors tend to respond to the human eye as they get more or less lightness and chroma.

I will release alongside this palette some minimal guidance of how to combine colors on acorn.firefox.com. This palette provides an easy to understand system where
0 is the lightest and 110 is the darkest, and 1-100 step towards the darkest value evenly. You could then  pretty much split
the scale in half to create light/dark mode safe combinations for background + text, icon + background, etc. But as mentioned before, more guidance to come.

I'm applying colors to tab groups here so made sure to get Amy Lee's approval.

I also ran this by theme reviewers.

UX org has also approved this work.

I also planned with #reusable-components-reviewers team to launch this at the beginning of the next cycle alongside a note to dev mailist announcing the changes.

You should notice some small differences on certain colors, but nothing too dramatic. Colors, besides themes, pretty much only show up as an accent (e.g. primary button) or for feedback (e.g. message bars). Before and after pics can be found [here](https://www.figma.com/design/ZDl1O6w3AA8CC2Keo8ExFg/Bug-1861526-before-and-afters?node-id=0-1&p=f&t=0HeNRoieubFL4ZFl-0).

Note: Storybook isn't playing nicely with oklch and we get some warnings for contrast. I talked to Mark Striemer, and for now we can land this but should look into a solution, if possible. I filed 1950988.

Note to ReComp: I touched up message bar's design slightly here by tweaking the border color.
I also used Julian Gaibler's help to ignore oklch for now since it was spitting errors in the Figma config.

oklch reads
w3: https://www.w3.org/TR/css-color-4/#lab-colors
tldr: https://chriscoyier.net/2023/10/20/more-oklch-musings/

- Bug: [1861526](https://bugzilla.mozilla.org/show_bug.cgi?id=1861526)
- Revision: [D239079](https://phabricator.services.mozilla.com/D239079)
- Committed on: 2025-04-08

### fix up link styles and tokens for the chrome

- Bug: [1956119](https://bugzilla.mozilla.org/show_bug.cgi?id=1956119)
- Revision: [D242831](https://phabricator.services.mozilla.com/D242831)
- Committed on: 2025-04-02

### Add comments indicating approximate px values to our space token variables in tokens-shared.css

- Bug: [1932933](https://bugzilla.mozilla.org/show_bug.cgi?id=1932933)
- Revision: [D243347](https://phabricator.services.mozilla.com/D243347)
- Committed on: 2025-03-31

### Part 1: create our icon-size token scale

- Bug: [1942110](https://bugzilla.mozilla.org/show_bug.cgi?id=1942110)
- Revision: [D241682](https://phabricator.services.mozilla.com/D241682)
- Committed on: 2025-03-20

### Standardize recurring user interface shadows as design tokens

- Bug: [1889754](https://bugzilla.mozilla.org/show_bug.cgi?id=1889754)
- Revision: [D236008](https://phabricator.services.mozilla.com/D236008)
- Committed on: 2025-03-13

### Make ghost buttons not change color on hover/active

Except on hcm / prefers-contrast.

- Bug: [1953581](https://bugzilla.mozilla.org/show_bug.cgi?id=1953581)
- Revision: [D241276](https://phabricator.services.mozilla.com/D241276)
- Committed on: 2025-03-13

### Fix missing color values in Figma token export when both brand and platform are defined

- Bug: [1952099](https://bugzilla.mozilla.org/show_bug.cgi?id=1952099)
- Revision: [D240564](https://phabricator.services.mozilla.com/D240564)
- Committed on: 2025-03-10

### Make ghost buttons inherit the text color when their background is transparent

- Bug: [1938535](https://bugzilla.mozilla.org/show_bug.cgi?id=1938535)
- Revision: [D237760](https://phabricator.services.mozilla.com/D237760)
- Committed on: 2025-02-15

### Make --button-background-color-ghost transparent in forced-colors and high-contrast modes in chrome

- Bug: [1940351](https://bugzilla.mozilla.org/show_bug.cgi?id=1940351)
- Revision: [D237239](https://phabricator.services.mozilla.com/D237239)
- Committed on: 2025-02-11

### Change tokens-config.js to reorganize --table-row-background-color tokens in Storybook token tables

- Bug: [1946872](https://bugzilla.mozilla.org/show_bug.cgi?id=1946872)
- Revision: [D237266](https://phabricator.services.mozilla.com/D237266)
- Committed on: 2025-02-11

### Move --table-row-background-color/-alternate design tokens to background-color table in Storybook

- Bug: [1941402](https://bugzilla.mozilla.org/show_bug.cgi?id=1941402)
- Revision: [D234720](https://phabricator.services.mozilla.com/D234720)
- Committed on: 2025-01-20

### Add --button-icon-fill and --button-icon-stroke to tokens-shared.css

**Patch Description:**

 Added new design tokens:

  -   `--button-icon-fill`
  -   `--button-icon-stroke`

 Updated `moz-button.css`:

  -   Removed the `--button-icon-fill` and `--button-icon-stroke` CSS variables.
  -   Replaced them with the new design tokens from `tokens-shared.css`.

Storybook:

  -  Included a preview of the new tokens in the `Icon-Color` Tokens Table.
{F11598738}

- Bug: [1932925](https://bugzilla.mozilla.org/show_bug.cgi?id=1932925)
- Revision: [D233968](https://phabricator.services.mozilla.com/D233968)
- Committed on: 2025-01-13

### Bug 1937739

- Bug: [1937739](https://bugzilla.mozilla.org/show_bug.cgi?id=1937739)
- Revision: [D232598](https://phabricator.services.mozilla.com/D232598)
- Committed on: 2024-12-19

### Part 1: Add --table-row-background-color/-alternate design tokens

- Bug: [1919313](https://bugzilla.mozilla.org/show_bug.cgi?id=1919313)
- Revision: [D231953](https://phabricator.services.mozilla.com/D231953)
- Committed on: 2024-12-18

### Use shared CSS var for defining common page-level content widths

* Add new token that builds CSS var

* Replace instances with new CSS var

- Bug: [1517856](https://bugzilla.mozilla.org/show_bug.cgi?id=1517856)
- Revision: [D229185](https://phabricator.services.mozilla.com/D229185)
- Committed on: 2024-11-19

### Part 2: fix color token usage in line with new Stylelint rule

- Bug: [1838298](https://bugzilla.mozilla.org/show_bug.cgi?id=1838298)
- Revision: [D222698](https://phabricator.services.mozilla.com/D222698)
- Committed on: 2024-09-27

### Remove --button-primary-bgcolor, --button-primary-hover-bgcolor, --button-primary-active-bgcolor, --button-primary-color

- Bug: [1920500](https://bugzilla.mozilla.org/show_bug.cgi?id=1920500)
- Revision: [D223137](https://phabricator.services.mozilla.com/D223137)
- Committed on: 2024-09-25

### Implement --text-color-disabled

- Bug: [1917337](https://bugzilla.mozilla.org/show_bug.cgi?id=1917337)
- Revision: [D222503](https://phabricator.services.mozilla.com/D222503)
- Committed on: 2024-09-18

### Remove --button-color

- Bug: [1919262](https://bugzilla.mozilla.org/show_bug.cgi?id=1919262)
- Revision: [D222439](https://phabricator.services.mozilla.com/D222439)
- Committed on: 2024-09-18

### Remove --button-bgcolor, --button-hover-bgcolor, --button-active-bgcolor

- Bug: [1918317](https://bugzilla.mozilla.org/show_bug.cgi?id=1918317)
- Revision: [D221922](https://phabricator.services.mozilla.com/D221922)
- Committed on: 2024-09-12

### Provide a chrome fallback when --button-*-bgcolor vars aren't set

This should fix the close buttons in the sidebar panes when using the
system theme in light mode.

Ideally the theming code would update the design tokens when it makes
sense based on the theme, rather than having the tokens depend on the
these CSS vars. That is tracked in bug 1835869.

- Bug: [1908692](https://bugzilla.mozilla.org/show_bug.cgi?id=1908692)
- Revision: [D221083](https://phabricator.services.mozilla.com/D221083)
- Committed on: 2024-09-05

### Replace visible comment with link to HCM Media Query docs

- Bug: [1915451](https://bugzilla.mozilla.org/show_bug.cgi?id=1915451)
- Revision: [D220990](https://phabricator.services.mozilla.com/D220990)
- Committed on: 2024-09-04

### Fixed text/color/deemphasized in tokens-figma.json for forcedColors

- Bug: [1913790](https://bugzilla.mozilla.org/show_bug.cgi?id=1913790)
- Revision: [D219529](https://phabricator.services.mozilla.com/D219529)
- Committed on: 2024-08-29

### add new tokens to standardize panel-list border colors

- Bug: [1913096](https://bugzilla.mozilla.org/show_bug.cgi?id=1913096)
- Revision: [D219167](https://phabricator.services.mozilla.com/D219167)
- Committed on: 2024-08-27

### Match select element styling in experimental section with other components

Went with adding margin-block-end to achieve the ~4px spacing between
label and select, and between select and description.

Also adds the "input-space-block" token.

- Bug: [1904094](https://bugzilla.mozilla.org/show_bug.cgi?id=1904094)
- Revision: [D216336](https://phabricator.services.mozilla.com/D216336)
- Committed on: 2024-07-29

### Generate JSON file for Figma from design tokens

- Bug: [1899294](https://bugzilla.mozilla.org/show_bug.cgi?id=1899294)
- Revision: [D206407](https://phabricator.services.mozilla.com/D206407)
- Committed on: 2024-07-09

### Focus outline CanvasText HCM

- Bug: [1860159](https://bugzilla.mozilla.org/show_bug.cgi?id=1860159)
- Revision: [D196632](https://phabricator.services.mozilla.com/D196632)
- Committed on: 2024-05-03

### Fix ./mach doc parsing errors

Removing "..." from code block examples as the docs parser doesn't like them and they don't really add clarity anyway.

- Bug: [1890592](https://bugzilla.mozilla.org/show_bug.cgi?id=1890592)
- Revision: [D207145](https://phabricator.services.mozilla.com/D207145)
- Committed on: 2024-04-10

### expand JSON design tokens docs

- Bug: [1881080](https://bugzilla.mozilla.org/show_bug.cgi?id=1881080)
- Revision: [D206375](https://phabricator.services.mozilla.com/D206375)
- Committed on: 2024-04-09

### Add a design tokens table to storybook

- Bug: [1857330](https://bugzilla.mozilla.org/show_bug.cgi?id=1857330)
- Revision: [D205927](https://phabricator.services.mozilla.com/D205927)
- Committed on: 2024-04-08

### Add 'buildtokens' mach command

This new command will make it easier to work with the JSON source of
truth for our design tokens. Unfortunately the noisy output when
building the tokens is expected. We can fix this issue by upgrading
to Style Dictionary v4 when it is available and changing the logging
level.[1]

[1] https://bugzilla.mozilla.org/show_bug.cgi?id=1889645

- Bug: [1888952](https://bugzilla.mozilla.org/show_bug.cgi?id=1888952)
- Revision: [D206561](https://phabricator.services.mozilla.com/D206561)
- Committed on: 2024-04-05

### Add design tokens docs to Firefox Source Docs

These docs were already present when running `mach storybook` but were
not hooked up to Firefox Source Docs. I also moved the files to a docs/
directory so that the folder structure is more clear.

I also changed the post-it notes layout to images so that the styling
would be consistent between Storybook and Firefox Source Docs. As part
of this, I added alt text to each graphic so that we weren't losing
information.

- Bug: [1888511](https://bugzilla.mozilla.org/show_bug.cgi?id=1888511)
- Revision: [D206070](https://phabricator.services.mozilla.com/D206070)
- Committed on: 2024-04-02

### Add simple tests for JSON tokens

- Bug: [1850611](https://bugzilla.mozilla.org/show_bug.cgi?id=1850611)
- Revision: [D203042](https://phabricator.services.mozilla.com/D203042)
- Committed on: 2024-03-26

### Create a JSON file source of truth for our design tokens

* Add light-dark transformer for generating web CSS
* Use value object in design-tokens.json
* Add HCM media queries to built CSS
* Add MPL license and how to edit file header
* Strip '-default' from token names and values
* Refactor generated media query placement within file.
* generate multiple CSS files from a single JSON file.
* add the :host(.anonymous-content-host) selector to the built CSS
* Output tokens in pre-defined order
* Generate CSS layer declarations and relevant selectors
* Sort tokens by t-shirt size and state semantically not alphabetically
* Add remaining tokens to design-tokens.json
* Add design tokens JSON docs

---------

Co-authored-by: Jules Simplicio <jsimplicio@mozilla.com>
Co-authored-by: Hanna Jones <hjones@mozilla.com>
Co-authored-by: Mark Striemer <mstriemer@mozilla.com>
Co-authored-by: Tim Giles <tgiles@mozilla.com>

- Bug: [1850611](https://bugzilla.mozilla.org/show_bug.cgi?id=1850611)
- Revision: [D204108](https://phabricator.services.mozilla.com/D204108)
- Committed on: 2024-03-26

### Clean up tokens files ahead of JSON source of truth setup

Changed
* `--color-background-*` are now part of the group of `--background-color` tokens
* `--box-background-color` is now part of the group of `--background-color` tokens as `--background-color-box`
* `--color-canvas` is now part of the group of `--background-color` tokens as `--background-color-canvas`
* `--border-interactive-*` are now part of the group of `--border-color` tokens and consequently now start with `--border-color`
* `--color-error-outline` is now an outline-specific token as `--outline-color-error`
* Comment headings were cleaned up as to follow the existing standard
* Better documentation behind the difference of "Base", "Application", and "Component" tiers in the design tokens documentation
* Tokens files are alphabetized

Removed
* `--outline-color-error` had duplicates in both high contrast mode media queries, so its value under `forced-colors` was removed
* "Base" and "Application" headings in tokens files were removed in order to lean in on the alphabetical order organization of token groups and promote a cleaner file and less confusion
* Documentation was edited down to not incude any guidance that we don't adhere to
* Remove duplicate interactive border color high contrast mode tokens in `tokens-brand.css` in favor of `tokens-shared.css`
* Remove `--button-border-color-primary` duplicate in `tokens-brand.css`
* Remove duplicate `--button-text-color` in `tokens-shared.css`

- Bug: [1881821](https://bugzilla.mozilla.org/show_bug.cgi?id=1881821)
- Revision: [D202767](https://phabricator.services.mozilla.com/D202767)
- Committed on: 2024-03-26

### Create reusable token for color used in the tab attention radial gradient

- Bug: [1877298](https://bugzilla.mozilla.org/show_bug.cgi?id=1877298)
- Revision: [D202736](https://phabricator.services.mozilla.com/D202736)
- Committed on: 2024-03-22

### upgrade to Storybook V7

This patch upgrades Storybook to the latest version. Had to do a decent bit of hacking around with our customizations to get them to keep working. Probably the biggest change was we now have to use an [indexer](https://storybook.js.org/docs/api/main-config-indexers) for our markdown stories, and in order to get the information we need we have to do the same transformations that we do in the loader. For that reason I moved a lot of the loader logic out into a utils file. It feels pretty redundant to have the loader and the indexer...but I'm not sure if there's an alternative right now.

Also worth noting - I turned off the auto generated docs in favor of our READMEs, which I added args tables to. We don't have these for all our components yet, so we might want to file bugs to start adding them. If we would prefer to keep those docs pages for now I think I can configure Storybook to keep generating them

- Bug: [1828737](https://bugzilla.mozilla.org/show_bug.cgi?id=1828737)
- Revision: [D197218](https://phabricator.services.mozilla.com/D197218)
- Committed on: 2024-03-13

### moz-button component

- Bug: [1791816](https://bugzilla.mozilla.org/show_bug.cgi?id=1791816)
- Revision: [D188122](https://phabricator.services.mozilla.com/D188122)
- Committed on: 2024-03-01

### Remove --brand-color-accent and --platform-color-accent tokens

- Bug: [1866649](https://bugzilla.mozilla.org/show_bug.cgi?id=1866649)
- Revision: [D203190](https://phabricator.services.mozilla.com/D203190)
- Committed on: 2024-03-01

### Add remaining space design tokens

Added
- `--space-medium`
- `--space-large`

Changed
- `--space-xlarge` has a new value and the old one is now `--space-xxlarge`

- Bug: [1882122](https://bugzilla.mozilla.org/show_bug.cgi?id=1882122)
- Revision: [D202739](https://phabricator.services.mozilla.com/D202739)
- Committed on: 2024-02-29

### Clean up remaining line height tokens that were left behind

Removed
* `--button-line-height` and `--input-text-line-height` no longer at use

- Bug: [1882177](https://bugzilla.mozilla.org/show_bug.cgi?id=1882177)
- Revision: [D202841](https://phabricator.services.mozilla.com/D202841)
- Committed on: 2024-02-27

### Opt for one standard `--text-color-deemphasized` value

- Bug: [1880573](https://bugzilla.mozilla.org/show_bug.cgi?id=1880573)
- Revision: [D202495](https://phabricator.services.mozilla.com/D202495)
- Committed on: 2024-02-26

### Remove `default` modifier in font weight token

- Bug: [1880569](https://bugzilla.mozilla.org/show_bug.cgi?id=1880569)
- Revision: [D202491](https://phabricator.services.mozilla.com/D202491)
- Committed on: 2024-02-23

### Refactor tokens-brand to use CSS layers

By using the CSS layers feature, we can simplify our prefers-contrast
and forced-colors media queries by ensuring that:
  - Forced colors styling has the highest precedence
  - Prefers contrast styling has the next highest precedence
  - Base styling has the lowest precedence

This allows us to remove the "@media not" queries from the various
tokens files without breaking the cascade and causing the brand or
platform tokens file to unintentionally overwrite token values in the
shared tokens file.

Bug 1879900 will handle moving the prefers-contrast and forced-colors
media queries into the main :root selector.

- Bug: [1878343](https://bugzilla.mozilla.org/show_bug.cgi?id=1878343)
- Revision: [D201170](https://phabricator.services.mozilla.com/D201170)
- Committed on: 2024-02-21

### Refactor tokens-platform to use CSS layers

By using the CSS layers feature, we can simplify our prefers-contrast
and forced-colors media queries by ensuring that:
  - Forced colors styling has the highest precedence
  - Prefers contrast styling has the next highest precedence
  - Base styling has the lowest precedence

This allows us to remove the "@media not" queries from the various
tokens files without breaking the cascade and causing the brand or
platform tokens file to unintentionally overwrite token values in the
shared tokens file.

Bug 1879900 will handle moving the prefers-contrast and forced-colors
media queries into the main :root selector.

- Bug: [1878343](https://bugzilla.mozilla.org/show_bug.cgi?id=1878343)
- Revision: [D201169](https://phabricator.services.mozilla.com/D201169)
- Committed on: 2024-02-21

### Refactor tokens-shared to use CSS layers

By using the CSS layers feature, we can simplify our prefers-contrast
and forced-colors media queries by ensuring that:
  - Forced colors styling has the highest precedence
  - Prefers contrast styling has the next highest precedence
  - Base styling has the lowest precedence

This allows us to remove the "@media not" queries from the various
tokens files without breaking the cascade and causing the brand or
platform tokens file to unintentionally overwrite token values in the
shared tokens file.

Bug 1879900 will handle moving the prefers-contrast and forced-colors
media queries into the main :root selector.

- Bug: [1878343](https://bugzilla.mozilla.org/show_bug.cgi?id=1878343)
- Revision: [D201168](https://phabricator.services.mozilla.com/D201168)
- Committed on: 2024-02-21

### Standardize headings 1-3

- Bug: [1877793](https://bugzilla.mozilla.org/show_bug.cgi?id=1877793)
- Revision: [D200203](https://phabricator.services.mozilla.com/D200203)
- Committed on: 2024-02-09

### Avoid using `font-weight: 300` and `font-weight: lighter`

- Bug: [1875396](https://bugzilla.mozilla.org/show_bug.cgi?id=1875396)
- Revision: [D199953](https://phabricator.services.mozilla.com/D199953)
- Committed on: 2024-02-08

### remove unset tokens from tokens-shared.css

- Bug: [1845630](https://bugzilla.mozilla.org/show_bug.cgi?id=1845630)
- Revision: [D200387](https://phabricator.services.mozilla.com/D200387)
- Committed on: 2024-02-01

### Improve spacing in preferences upon standardizing line height values

- Bug: [1872788](https://bugzilla.mozilla.org/show_bug.cgi?id=1872788)
- Revision: [D197614](https://phabricator.services.mozilla.com/D197614)
- Committed on: 2024-01-30

### In order to support all languages and scripts rely on the default / `normal`

Removed
* `--line-height-default` no longer exists in order to favor the normal default at the root.
* `--line-height-small` no longer exists in order to favor the normal default in all instances.

- Bug: [1872788](https://bugzilla.mozilla.org/show_bug.cgi?id=1872788)
- Revision: [D197613](https://phabricator.services.mozilla.com/D197613)
- Committed on: 2024-01-30

### Use moz-message-bar instead of message-bar in notificationbox.js

This patch updates the `NotificationMessage` element in `notificationbox.js` so that it extends our newer `moz-message-bar` component instead of the deprecated `message-bar` component. Many of the changes are just dealing with the implications of making things async (so that we can ensure `moz-message-bar.mjs` gets imported). I tried to break out places where I modified related code and tests into separate patches to mitigate some of the review pain here.

This patch solves a longstanding issue where we were loading `in-content/common-shared.css` in the chrome since it gets used by the `message-bar` element. It also makes some small visual changes to our infobars (slight outline, icon colors, adds a bit of spacing).

- Bug: [1845150](https://bugzilla.mozilla.org/show_bug.cgi?id=1845150)
- Revision: [D189872](https://phabricator.services.mozilla.com/D189872)
- Committed on: 2024-01-10

### add design tokens for moz-button-group

This patch introduces a simple spacing token for use in `moz-button-group`.

- Bug: [1826833](https://bugzilla.mozilla.org/show_bug.cgi?id=1826833)
- Revision: [D180697](https://phabricator.services.mozilla.com/D180697)
- Committed on: 2024-01-05

### Introduce red tokens for form input error state (descriptive error text and focus outline)

Added
- `--color-red-20`
- `--color-error-outline`
- `--text-color-error`
- `.text-error` helper class

- Bug: [1868412](https://bugzilla.mozilla.org/show_bug.cgi?id=1868412)
- Revision: [D195568](https://phabricator.services.mozilla.com/D195568)
- Committed on: 2023-12-07

### Remove "Base" comment heading on both `tokens-brand.css` and `tokens-platform.css` above "Typography" tokens

Removed
- "Base" comment heading on brand and platform sheets that don't include base tokens.

Fixed
- Commend headings in all token files

- Bug: [1865750](https://bugzilla.mozilla.org/show_bug.cgi?id=1865750)
- Revision: [D194165](https://phabricator.services.mozilla.com/D194165)
- Committed on: 2023-12-06

### How to guide for design tokens

- Bug: [1825032](https://bugzilla.mozilla.org/show_bug.cgi?id=1825032)
- Revision: [D189004](https://phabricator.services.mozilla.com/D189004)
- Committed on: 2023-12-06

### Convert shopping-card to moz-card

This change allows us to refactor the shopping-card to have its ratings
case without needing to duplicate the card widget itself. Additionally,
this will allow us to use the card widget for the translations case in
about:preferences.

The button styles in moz-card.css will need to be de-duplicated in the
future, once we figure out the moz-button widget.

- Bug: [1846846](https://bugzilla.mozilla.org/show_bug.cgi?id=1846846)
- Revision: [D187712](https://phabricator.services.mozilla.com/D187712)
- Committed on: 2023-11-29

### Apply standardized heading font size to error pages

- Bug: [1854551](https://bugzilla.mozilla.org/show_bug.cgi?id=1854551)
- Revision: [D189010](https://phabricator.services.mozilla.com/D189010)
- Committed on: 2023-09-22

### Part 6: Use design system typography in protection and panels

- Bug: [1838939](https://bugzilla.mozilla.org/show_bug.cgi?id=1838939)
- Revision: [D186035](https://phabricator.services.mozilla.com/D186035)
- Committed on: 2023-09-19

### Part 1: Add typography design tokens

- Bug: [1838939](https://bugzilla.mozilla.org/show_bug.cgi?id=1838939)
- Revision: [D182115](https://phabricator.services.mozilla.com/D182115)
- Committed on: 2023-09-19

### Add an .anonymous-content-host class to AnonymousContent-created hosts, and use that in design-tokens*.css

- Bug: [1850811](https://bugzilla.mozilla.org/show_bug.cgi?id=1850811)
- Revision: [D187195](https://phabricator.services.mozilla.com/D187195)
- Committed on: 2023-09-01

### Clean-up high-contrast declarations

No behavior change (though I'd note some of the colors don't really
make sense to me).

You can get those declarations to take effect on other platforms by
tweaking the color settings (always / never override colors, etc),
it's just the default setting which is different on Windows and
elsewhere.

Though you could argue we might not want to force colors in chrome
ever? We could do that with `forced-color-adjust: none` as needed.

Depends on D187193

- Bug: [1850811](https://bugzilla.mozilla.org/show_bug.cgi?id=1850811)
- Revision: [D187194](https://phabricator.services.mozilla.com/D187194)
- Committed on: 2023-09-01

### Clean up dark colors by using light-dark()

This is simpler and also has the benefit of respecting the color-scheme
css property just like system colors do.

Depends on D187192

- Bug: [1850811](https://bugzilla.mozilla.org/show_bug.cgi?id=1850811)
- Revision: [D187193](https://phabricator.services.mozilla.com/D187193)
- Committed on: 2023-09-01

### Use standard system colors rather than -moz-nativehyperlinktext

These do the right thing on chrome contexts to use the actual native
colors, so no need to use the prefixed ones.

- Bug: [1850811](https://bugzilla.mozilla.org/show_bug.cgi?id=1850811)
- Revision: [D187192](https://phabricator.services.mozilla.com/D187192)
- Committed on: 2023-09-01

### Implement HCM designs for moz-message-bar

- Bug: [1841872](https://bugzilla.mozilla.org/show_bug.cgi?id=1841872)
- Revision: [D184258](https://phabricator.services.mozilla.com/D184258)
- Committed on: 2023-08-03

### Implement dark theme designs for moz-message-bar

- Bug: [1841870](https://bugzilla.mozilla.org/show_bug.cgi?id=1841870)
- Revision: [D184249](https://phabricator.services.mozilla.com/D184249)
- Committed on: 2023-08-03

### Part 4: Implement new colors of the moz-message-bar custom element

- Bug: [1838223](https://bugzilla.mozilla.org/show_bug.cgi?id=1838223)
- Revision: [D184031](https://phabricator.services.mozilla.com/D184031)
- Committed on: 2023-08-03

### Part 3: Implement border-radius rules of the moz-message-bar custom element

- Bug: [1838223](https://bugzilla.mozilla.org/show_bug.cgi?id=1838223)
- Revision: [D183780](https://phabricator.services.mozilla.com/D183780)
- Committed on: 2023-08-03

### update link styles to use tokens

Decided to save the work of creating link utility classes/shared styles for when we have a clearer sense of what that should look like. Instead I went down the path of trying to remove/replace all references to `--in-content-link-color-*` vars to see how that process goes.

- Bug: [1826829](https://bugzilla.mozilla.org/show_bug.cgi?id=1826829)
- Revision: [D182254](https://phabricator.services.mozilla.com/D182254)
- Committed on: 2023-07-31

### fix focusring in non-browser themed dialogs

- Bug: [1835581](https://bugzilla.mozilla.org/show_bug.cgi?id=1835581)
- Revision: [D179453](https://phabricator.services.mozilla.com/D179453)
- Committed on: 2023-06-03

### Make --panel-description-color and --in-content-deemphasized-text aliases of --text-color-deemphasized

- Bug: [1831642](https://bugzilla.mozilla.org/show_bug.cgi?id=1831642)
- Revision: [D177305](https://phabricator.services.mozilla.com/D177305)
- Committed on: 2023-05-10

### adding design tokens to Storybook project

This adds the file design-tokens.css which hosts our
tier 1 and tier 2 design tokens. Components can use these
to define their own tier 3 tokens.

- Bug: [1798404](https://bugzilla.mozilla.org/show_bug.cgi?id=1798404)
- Revision: [D164507](https://phabricator.services.mozilla.com/D164507)
- Committed on: 2023-04-24
