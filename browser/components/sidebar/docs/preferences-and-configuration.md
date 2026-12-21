# Preferences and Configuration

Sidebar preferences cover three different things: settings users can change in the UI, flags that control feature availability, and values Firefox writes to remember state.

## User settings

| Preference | Type and values | What it controls |
| --- | --- | --- |
| `sidebar.verticalTabs` | Boolean | `true` places the tab strip in the launcher; `false` uses the horizontal tabs toolbar. |
| `sidebar.position_start` | Boolean | `true` places the sidebar at the start edge of the window (left in a LTR interface); `false` places it at the opposite edge. |
| `sidebar.visibility` | String; see below | Determines whether the launcher stays visible, expands on hover, or is hidden, and what the Sidebar toolbar button does. |
| `sidebar.main.tools` | Comma-separated string of tool IDs and extension IDs | Stores which tools and extension buttons appear in the launcher. **Customize Sidebar** updates this list. Don't edit its default to introduce a tool; use [Adding a Sidebar Tool](adding-a-sidebar-tool.md#decide-who-gets-the-launcher-button). |

### Visibility and tab orientation

| Tab orientation | Valid `sidebar.visibility` values | Default for this orientation |
| --- | --- | --- |
| Vertical | `always-show`, `expand-on-hover`, `hide-sidebar` | `always-show` |
| Horizontal | `hide-on-close`, `hide-launcher` | `hide-on-close` |

`firefox.js` declares `always-show` as the default value, but {searchfox}`SidebarManager <browser/components/sidebar/SidebarManager.sys.mjs>` normalizes visibility on startup and when the orientation changes. For example, switching from vertical `expand-on-hover` to horizontal tabs selects `hide-on-close`. Switching back can restore `expand-on-hover` during the same browser session. Set the orientation first when reproducing a visibility issue, then set the mode. For the effects of each value, see [Sidebar Behavior](sidebar-behavior.md#visibility-modes).

## Feature availability

These boolean prefs control whether a feature is available, not whether
the user chose to add its tool to the launcher.

| Preference | When enabled |
| --- | --- |
| `sidebar.revamp` | Uses the redesigned sidebar. Vertical tabs require it: enabling vertical tabs turns it on; disabling it switches back to horizontal tabs. |
| `sidebar.updatedBookmarks.enabled` | Uses the updated Bookmarks panel in the redesigned sidebar instead of the legacy document. |
| `sidebar.openTabsPanel.enabled` | Makes the Open Tabs panel available in the redesigned sidebar. |
| `browser.resourceMonitor.enabled` | Makes Resource Monitor available. Its one-time tool migration also waits for this pref. |
| `browser.contextual-password-manager.enabled` | Makes the Passwords panel available. Its migration uses this pref as well. |

Other panels can have their own flags. Check the {searchfox}`panel registry <browser/components/sidebar/browser-sidebar.js>` to find the preference a specific panel reads.

### Nimbus

The `sidebar` feature in the {searchfox}`Nimbus feature manifest <toolkit/components/nimbus/FeatureManifest.yaml>` can supply values for `revamp`, `verticalTabs`, and `visibility`, with an optional minimum Firefox version. For a new eligible enrollment, SidebarManager writes the supplied values to the profile's user preferences. This is Sidebar-specific: the values can remain after unenrollment, so the end of an experiment doesn't necessarily restore the declared defaults. The {searchfox}`Sidebar Nimbus tests <browser/components/sidebar/tests/browser/browser_sidebar_nimbus.js>` show which values an enrollment writes.

## State Firefox maintains internally

These preferences are useful when diagnosing a profile but are not controls in Customize Sidebar.

| Preference | Type and contents | Purpose |
| --- | --- | --- |
| `sidebar.backupState` | JSON string containing a sidebar state object | Provides a fallback when there is no opener snapshot or session state to apply. See [State Management](state-management.md). |
| `sidebar.installed.extensions` | Comma-separated string of extension IDs | Tracks extensions that have provided sidebar panels. Separate from whether their buttons are selected in `sidebar.main.tools`. |
| `sidebar.newTool.migration.<toolID>` | JSON string; may contain `visibilityPref` (string) and `alreadyShown` (boolean) | Configures and records a one-time addition to the launcher. Firefox writes `alreadyShown` after processing it. |
| `sidebar.old-sidebar.has-used`, `sidebar.new-sidebar.has-used` | Boolean | Record whether a panel has been opened in each sidebar design. |
| `sidebar.verticalTabs.dragToPinPromo.dismissed` | Boolean | Records whether to suppress the drag-to-pin CTA. |
| `sidebar.notification.badge.<toolID>` | Boolean | Stores whether a tool has a notification badge. |
| `sidebar.nimbus` | String of the form `slug:branch` | Records the last Sidebar enrollment applied so the same branch doesn't overwrite preferences again. |

## Animation controls for debugging

`sidebar.animation.enabled` is a boolean that controls sidebar view transitions. The integer prefs `sidebar.animation.expand-on-hover.duration-ms` and `sidebar.animation.expand-on-hover.delay-duration-ms` control the hover animation duration and the delay before expansion, in milliseconds. They do not select a visibility mode.
