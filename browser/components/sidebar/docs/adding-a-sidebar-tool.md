# Adding a Sidebar Tool

Registering a panel lets Firefox open it. Making it a tool lets users add it to the launcher through **Customize Sidebar**. Putting it in the launcher by default is a separate decision. This guide uses the **Resource Monitor** as an example of a tool that reuses an existing page and is added to the launcher when its feature is enabled.

## Before you start

Coordinate with Product and UX before starting engineering work on a new panel. Agree on the user need, whether the sidebar is the right place for it, and how the main interactions should work at sidebar widths.

## Create or reuse a panel document

The controller needs a URL that it can load in the sidebar browser. The Resource Monitor reuses `about:processes?groupby=tab`. If the feature needs a dedicated sidebar UI, see how {searchfox}`sidebar-opentabs.html <browser/components/sidebar/sidebar-opentabs.html>` loads its component and Fluent resources, and how {searchfox}`jar.mn <browser/components/sidebar/jar.mn>` packages the document, module, and stylesheet at their chrome URLs.

Keep feature-specific controls in the panel document; the controller handles opening, switching, and closing it. See [Sidebar Panels](sidebar-panels.md#shared-ui-and-panel-content) for component reuse, list virtualization, and focus conventions.

## Register the panel

Add the entry in `SidebarController.generateSidebarsMap()` in {searchfox}`browser-sidebar.js <browser/components/sidebar/browser-sidebar.js>`. Use `registerPrefSidebar()` if a boolean preference controls whether the panel is available. The Resource Monitor registration uses:

| Field | Value |
| --- | --- |
| Command ID | `viewResourceMonitorSidebar`, the key used to open the panel |
| Panel URL | `about:processes?groupby=tab` |
| Availability preference | `browser.resourceMonitor.enabled` |
| Menu and launcher labels | `menu-view-resource-monitor` and `sidebar-menu-resource-monitor-label` in {searchfox}`sidebar.ftl <browser/locales/en-US/browser/sidebar.ftl>` |
| Icon | `chrome://browser/skin/lightning-bolt.svg` |

Provide the menu IDs and localized labels for the entry points you're adding, and a shortcut ID if the feature has a dedicated shortcut. Declare any new availability pref in {searchfox}`firefox.js <browser/app/profile/firefox.js>`.

## Make the tool selectable

Map the command ID to a stable **tool ID** in `toolsNameMap` in the controller. The Resource Monitor maps `viewResourceMonitorSidebar` to
`resourcemonitor`. The tool ID, not the command ID, is what Firefox stores in the comma-separated `sidebar.main.tools` preference.

Once the panel is available, that mapping makes the tool selectable in **Customize Sidebar**; no separate checkbox is needed. A tool that isn't in `sidebar.main.tools` starts unchecked. Turning it on there adds the launcher button. If the panel's availability pref is off, the tool doesn't appear as a choice even if its ID is already in the list.

## Decide who gets the launcher button

| Goal | Change |
| --- | --- |
| Let users opt in | Register and map the tool. Do not add a default or migration. |
| Enable it by default for new Sidebar users | Add its tool ID to `DEFAULT_LAUNCHER_TOOLS` in {searchfox}`SidebarManager.sys.mjs <browser/components/sidebar/SidebarManager.sys.mjs>`. Make sure the panel is available by default wherever that default is intended to apply. |
| Introduce it to existing profiles | Add a one-time `sidebar.newTool.migration.<toolID>` preference in `firefox.js`. Use `{}` if the panel is already available, or include `visibilityPref` to wait until it's enabled. |

The default list applies for profiles that have not yet used the redesigned sidebar. It does not overwrite an existing tool list.

The Resource Monitor uses a conditional migration:

```js
pref(
  "sidebar.newTool.migration.resourcemonitor",
  '{"visibilityPref":"browser.resourceMonitor.enabled"}'
);
```

The preference suffix must match the **tool ID**. When the availability pref becomes true, the manager appends the tool if it isn't already in the list and records `alreadyShown` for that profile. If the user removes the button later, rerunning the migration doesn't add it back. A tool can be in both the default list and the migration without appearing twice. The migration doesn't enable the panel itself; set the availability pref separately.

## Check the integration

- **Panel:** Open the tool from the launcher and check the document, icon, and localized label. Check the menu or shortcut if the panel has one. Verify keyboard opening and closing as well as switching between panels.
- **Availability and customization:** Check that the tool is absent when the feature is off. When it is on, turn the tool on and off in Customize Sidebar and check that the launcher follows.
- **Defaults and migration:** If you change defaults, check a fresh profile and one with an existing tool list. If you add a migration, check that it preserves existing tools, waits for the visibility pref when configured, and persists removal after its first run.

Use {searchfox}`SidebarTestUtils <browser/components/sidebar/tests/SidebarTestUtils.sys.mjs>` to open panels in browser-chrome tests. The {searchfox}`tools migration tests <browser/components/sidebar/tests/browser/browser_tools_migration.js>` include the Resource Monitor's visibility-gated migration and examples of checking that existing customization is kept.
