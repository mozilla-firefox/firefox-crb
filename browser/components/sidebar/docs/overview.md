# Overview

The sidebar is part of the Firefox desktop browser window. It gives users access to tools such as Bookmarks, History, and Synced Tabs without leaving the current page. It also provides a home for the browser's tab strip when vertical tabs are enabled.

## Legacy and redesigned sidebars

Both designs use the same per-window `SidebarController` to open and close panels. The legacy sidebar uses a menu in the panel header to switch between panels. The redesigned sidebar, enabled by `sidebar.revamp`, adds a launcher for tools, a **Customize Sidebar** panel, and support for vertical tabs. The launcher can also be used with horizontal tabs.

With horizontal tabs, turning off **Open tools from sidebar** replaces the launcher with a switcher in the panel header, similar to the legacy sidebar.

## Anatomy

The example below shows the sidebar on the left, with vertical tabs enabled and the History panel open. The launcher sits at the window edge, and the open panel sits between the launcher and the web page. Closing the panel does not necessarily hide the launcher; that depends on the sidebar's visibility setting.

```text
+--------------------+------------------+------------------+
| Launcher           | History panel    | Web page         |
|                    |                  |                  |
| Vertical tabs      | History content  |                  |
|                    |                  |                  |
| Tool buttons       |                  |                  |
| Customize Sidebar  |                  |                  |
+--------------------+------------------+------------------+
```

| Term | Definition |
| --- | --- |
| Sidebar | The overall browser UI for the launcher and panels. |
| Launcher | The strip that holds tool buttons and, when enabled, vertical tabs. |
| Tool | An entry point to a sidebar feature. For example, the History button is a tool. |
| Panel | The content shown beside the page when a sidebar feature is open. Firefox and WebExtensions can provide panels. |
| Vertical tabs | The browser's regular tab strip displayed in the launcher instead of horizontally in the toolbar. |
| Customize Sidebar | The settings panel for choosing tools, switching tab orientation, and changing the sidebar's position and visibility. |

## Where to start in the code

The implementation lives in {searchfox}`browser/components/sidebar/ <browser/components/sidebar>`.

| If you're changing… | Start here |
| --- | --- |
| Launcher buttons or their interactions | {searchfox}`sidebar-main.mjs <browser/components/sidebar/sidebar-main.mjs>` renders the launcher. |
| How a panel is registered, opened, or closed | {searchfox}`browser-sidebar.js <browser/components/sidebar/browser-sidebar.js>` defines the per-window controller. For an example of panel content, see {searchfox}`sidebar-history.mjs <browser/components/sidebar/sidebar-history.mjs>`. |
| Settings or window behavior | {searchfox}`sidebar-customize.mjs <browser/components/sidebar/sidebar-customize.mjs>` implements the settings panel. {searchfox}`SidebarManager.sys.mjs <browser/components/sidebar/SidebarManager.sys.mjs>` coordinates shared preferences, while {searchfox}`SidebarState.sys.mjs <browser/components/sidebar/SidebarState.sys.mjs>` tracks per-window state, such as launcher visibility and panel width. |
