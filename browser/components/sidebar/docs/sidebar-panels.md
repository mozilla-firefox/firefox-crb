# Sidebar Panels

A panel is a document shown in the sidebar's dedicated browser element. The launcher is one way to open it, not where its content lives. Menus, shortcuts, and the panel-header switcher can open the same panel through the window's `SidebarController`.

## Panel registration and tool IDs

{searchfox}`SidebarController <browser/components/sidebar/browser-sidebar.js>` keeps a registry of panels for each window. Each entry has a **command ID** and a document URL. It can also supply metadata such as an icon, menu and shortcut IDs, and the localized label. Built-in entries are defined in `generateSidebarsMap()`; some use `registerPrefSidebar()` to make the panel available only when a feature preference is on.

The command ID identifies the panel to open, switch to, or restore. A **tool ID** identifies a launcher entry in the user's tool configuration. For example, `viewHistorySidebar` is the History command and `history` is its tool ID. `toolsNameMap` links the two for built-in launcher tools. Registering a panel doesn't by itself add a tool to the launcher. **Customize Sidebar** is a panel with its own entry point, not one of the configurable tools.

## What happens when a panel opens or closes?

| Action | What the controller does |
| --- | --- |
| Open a panel | Checks that the panel is available, updates the selected command and the header, and loads the registered URL in the sidebar browser. |
| Switch panels | Reuses the same browser element for the new panel. |
| Close a panel | Sends the cancelable `SidebarWillHide` event. If the close proceeds, it unloads the panel document by replacing it with `about:blank` and hides the panel and its splitter. |
| Restore a panel | Uses `showInitially()` to load it without sending the user-open focus event. |

Panels shouldn't rely on their document staying alive after a close. For example, History attaches its observers and focus listener when its component connects and removes them when it disconnects.

## Shared UI and panel content

The redesigned sidebar's shared {searchfox}`panel header <browser/components/sidebar/sidebar-panel-header.mjs>` shows the active panel's title, actions, and close button. When horizontal tabs are in `hide-launcher` mode, a switcher replaces the plain title. The legacy sidebar uses its own header in browser chrome.

For built-in panels, the controller's `revampL10nId` supplies the header label; sidebar strings are defined in {searchfox}`sidebar.ftl <browser/locales/en-US/browser/sidebar.ftl>`. The panel document handles its own content and controls. Several panels extend {searchfox}`SidebarPage <browser/components/sidebar/sidebar-page.mjs>`, which provides shared helpers for context menus, list navigation, and focus.

Use [Firefox's reusable desktop components](https://firefoxux.github.io/firefox-desktop-components/) for standard controls and layouts rather than building panel-specific versions. For example, History uses `moz-button` and `moz-card`.

For lists that can grow with user data, use the shared {searchfox}`virtual-list <browser/components/firefoxview/fxview-tab-list.mjs>` instead of rendering every row at once. See {searchfox}`sidebar-tab-list.mjs <browser/components/sidebar/sidebar-tab-list.mjs>` for a sidebar example. Check that both scrolling and keyboard navigation can reach rows that weren't rendered initially.

| Panel | Command ID | Lit Component |
| --- | --- | --- |
| Bookmarks | `viewBookmarksSidebar` | {searchfox}`sidebar-bookmarks.mjs <browser/components/sidebar/sidebar-bookmarks.mjs>` |
| History | `viewHistorySidebar` | {searchfox}`sidebar-history.mjs <browser/components/sidebar/sidebar-history.mjs>` |
| Synced Tabs | `viewTabsSidebar` | {searchfox}`sidebar-syncedtabs.mjs <browser/components/sidebar/sidebar-syncedtabs.mjs>` |
| Open Tabs | `viewOpenTabsSidebar` | {searchfox}`sidebar-opentabs.mjs <browser/components/sidebar/sidebar-opentabs.mjs>` |
| Customize Sidebar | `viewCustomizeSidebar` | {searchfox}`sidebar-customize.mjs <browser/components/sidebar/sidebar-customize.mjs>` |

The registry also hosts panels implemented outside the Sidebar component, such as the Resource Monitor. See [Adding a Sidebar Tool](adding-a-sidebar-tool.md) to make a built-in panel selectable in Customize Sidebar or add it to the launcher by default.

## WebExtension panels

Extensions declare a panel with the {searchfox}`sidebar_action manifest key <browser/components/extensions/schemas/sidebar_action.json>`. {searchfox}`ext-sidebarAction.js <browser/components/extensions/parent/ext-sidebarAction.js>` registers it with the controller and provides the title, icon, and panel URL. The sidebar browser loads {searchfox}`webext-panels.xhtml <browser/base/content/webext-panels.xhtml>` first; that wrapper loads the extension's document in a nested browser.

An extension therefore uses the same sidebar host and opening commands as a built-in panel, but it owns its document and does not extend `SidebarPage`. Loading the wrapper does not mean the extension's content has finished loading.
